import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { Prisma, type PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { lockRoom } from '../services/access';
import { activationForContracts, contractActivation, ensureTenancySigning, notifyActivation, readSigningEvidence, tenancySigningAvailable } from '../services/tenancy-activation';
import { check } from '../utils/errors';
import { id } from '../validators';
import type { Actor } from '../middlewares/auth';

type Tx = Prisma.TransactionClient;
type Choice = 'SIGNED' | 'NOT_SIGNED';
type Signing = { id: string; tenancyId: string; ownerId: string; signerId: string };
type Event = { id: string; party: 'host' | 'tenant'; choice: Choice };
const base = '/rooms/:id/signing';

export { tenancySigningAvailable } from '../services/tenancy-activation';

async function scope(tx: Tx, roomId: string, actor: Actor) {
  check(actor.role === 'host' || (actor.role === 'tenant' && actor.tenantId), 403,
    'FORBIDDEN', 'Chỉ chủ trọ và người thuê liên quan được xem xác nhận ký.');
  const now = new Date();
  const room = await tx.room.findFirst({
    where: { id: roomId, ...(actor.role === 'host'
      ? { property: { ownerId: actor.id } }
      : { tenancies: { some: { tenantId: actor.tenantId!, endedAt: null } } }) },
    select: { code: true, property: { select: { ownerId: true, owner: { select: {
      fullName: true, disabled: true, landlordProfile: { select: { status: true } },
    } } } } },
  });
  check(room, 404, 'SIGNING_ROOM_NOT_FOUND', 'Phòng không thuộc phạm vi quản lý hoặc lưu trú của bạn.');
  const { ownerId, owner } = room.property;
  check(!owner.disabled && owner.landlordProfile?.status === 'APPROVED', 409,
    'SIGNING_OWNER_UNAVAILABLE', 'Chủ trọ hiện chưa đủ điều kiện xác nhận.');
  const contracts = await tx.contract.findMany({ where: { roomId, active: true } });
  const named = new Set(contracts.map(row => row.tenantId));
  const stays = await tx.tenancy.findMany({
    where: { roomId, endedAt: null, ...(actor.role === 'tenant' ? { tenantId: actor.tenantId! } : {}),
      OR: [{ startedAt: { lte: now } }, { tenantId: { in: [...named] } }],
      tenant: { user: { role: 'tenant', disabled: false } } },
    orderBy: { id: 'asc' },
    select: { id: true, tenantId: true, startedAt: true, tenant: { select: { fullName: true, user: { select: { id: true } } } } },
  });
  const residents = stays.flatMap(stay => stay.tenant.user ? [{
    tenancyId: stay.id, tenantId: stay.tenantId, signerId: stay.tenant.user.id, name: stay.tenant.fullName,
    namedInContract: named.has(stay.tenantId), canConfirm: stay.startedAt <= now,
  }] : []);
  return { roomCode: room.code, ownerId, ownerName: owner.fullName, residents, contracts };
}

async function view(tx: Tx, roomId: string, actor: Actor) {
  const { roomCode, ownerName, residents, contracts } = await scope(tx, roomId, actor);
  const rows = residents.length ? await readSigningEvidence(tx, [roomId]) : [];
  const signings = rows.filter(row => residents.some(r => r.tenancyId === row.tenancyId && r.signerId === row.signerId));
  const current = await activationForContracts(tx, contracts, rows);
  return { roomCode, ownerName,
    available: residents.filter(r => !signings.some(s => s.tenancyId === r.tenancyId) &&
      r.canConfirm && (actor.role === 'host' || r.namedInContract)).map(({ tenancyId, name, namedInContract }) => ({ tenancyId, name, namedInContract })),
    signings: signings.map(s => {
      const resident = residents.find(r => r.tenancyId === s.tenancyId)!;
      const contract = current.find(row => row.tenantId === resident.tenantId);
      const activation = contract?.activation ?? contractActivation(null, s);
      return { id: s.id, name: resident.name, host: s.host, tenant: s.tenant, canConfirm: resident.canConfirm,
        activation, contractId: contract?.id ?? null,
        canComplete: actor.role === 'host' && !current.length && activation.code === 'MISSING_CONTRACT',
        ...(actor.role === 'host' && !current.length ? { tenantId: resident.tenantId } : {}),
        roomHasOtherPayer: !!current.length && !contract,
        expectedChoiceId: actor.role === 'host' ? s.hostChoiceId : s.tenantChoiceId, requestId: randomUUID() };
    }),
  };
}

export function tenancySigningRoutes(db: PrismaClient) {
  const r = Router();
  r.use(base, async (_req, _res, next) => {
    check(await tenancySigningAvailable(db), 503, 'TENANCY_SIGNING_UNAVAILABLE', 'Xác nhận ký theo lượt lưu trú chưa được bật.');
    next();
  });
  r.get(base, async (req, res) => {
    const room = id.parse(req.params.id);
    res.json({ data: await db.$transaction(tx => view(tx, room, res.locals.actor),
      { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead }) });
  });
  r.post(base, async (req, res) => {
    const actor = res.locals.actor, room = id.parse(req.params.id);
    const { tenancyId } = z.strictObject({ tenancyId: id }).parse(req.body);
    const data = await db.$transaction(async tx => {
      await lockRoom(tx, room);
      const { ownerId, residents } = await scope(tx, room, actor);
      const signer = residents.find(s => s.tenancyId === tenancyId && s.canConfirm && (actor.role === 'host' || s.namedInContract));
      check(signer, 404, 'SIGNING_PARTY_UNAVAILABLE', 'Người được chọn chưa đủ điều kiện xác nhận tại phòng này.');
      await ensureTenancySigning(tx, { ...signer, ownerId, roomId: room });
      return view(tx, room, actor);
    });
    res.json({ data });
  });
  r.post(base + '/:signingId/choice', async (req, res) => {
    const actor = res.locals.actor, room = id.parse(req.params.id), signingId = id.parse(req.params.signingId);
    const { requestId, expectedChoiceId, choice } = z.strictObject({
      requestId: id, expectedChoiceId: id.nullable(), choice: z.enum(['SIGNED','NOT_SIGNED']),
    }).parse(req.body);
    const data = await db.$transaction(async tx => {
      await lockRoom(tx, room);
      const { ownerId, residents, contracts } = await scope(tx, room, actor);
      const [subject] = await tx.$queryRaw<Signing[]>`
        SELECT id, "tenancyId", "ownerId", "signerId" FROM public."TenancySigning"
        WHERE id = ${signingId}::uuid AND "roomId" = ${room}::uuid AND "ownerId" = ${ownerId}::uuid
      `;
      const resident = subject && residents.find(s => s.tenancyId === subject.tenancyId && s.signerId === subject.signerId);
      check(subject && resident &&
        (actor.role === 'host' || subject.signerId === actor.id), 404, 'SIGNING_PARTY_UNAVAILABLE', 'Bạn không phải bên ký của hồ sơ này.');
      check(resident.canConfirm, 409, 'STAY_NOT_STARTED', 'Chỉ có thể xác nhận khi lượt lưu trú bắt đầu.');
      const [prior] = await tx.$queryRaw<(Event & { signingId: string; actorId: string })[]>`
        SELECT id, party, choice, "signingId", "actorId" FROM public."TenancySigningChoice" WHERE id = ${requestId}::uuid
      `;
      if (prior) {
        check(prior.signingId === signingId && prior.actorId === actor.id && prior.choice === choice,
          409, 'SIGNING_REQUEST_CHANGED', 'Mã xác nhận đã được dùng cho một lựa chọn khác.');
      } else {
        const [last] = await tx.$queryRaw<Event[]>`
          SELECT id, party, choice FROM public."TenancySigningChoice"
          WHERE "signingId" = ${signingId}::uuid AND party = ${actor.role} ORDER BY sequence DESC LIMIT 1
        `;
        check((last?.id ?? null) === expectedChoiceId, 409, 'SIGNING_CHOICE_CHANGED',
          'Lựa chọn đã thay đổi trên thiết bị khác. Hãy tải lại.');
        if (last?.choice !== choice) await tx.$executeRaw`
          INSERT INTO public."TenancySigningChoice" (id, "signingId", party, choice, "actorId")
          VALUES (${requestId}::uuid, ${signingId}::uuid, ${actor.role}, ${choice}, ${actor.id}::uuid)
        `;
        if (last?.choice !== choice && choice === 'SIGNED') {
          const contract = contracts.find(row => row.tenantId === resident.tenantId);
          if (contract) {
            const evidence = (await readSigningEvidence(tx, [room])).find(row => row.id === signingId);
            const [current] = await activationForContracts(tx, [contract], evidence ? [evidence] : []);
            if (current.activation.canInvoice && evidence) await notifyActivation(tx, current, evidence);
          }
        }
      }
      return view(tx, room, actor);
    }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
    res.json({ data });
  });
  return r;
}
