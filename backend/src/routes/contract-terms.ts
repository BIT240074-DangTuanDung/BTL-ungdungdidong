import { Router } from 'express';
import { Prisma, type PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { check } from '../utils/errors';
import { date, id, meter, pageQuery, paging } from '../validators';
import { contractTermsBody, editableClauses } from '../validators/contract-terms';
import { invoiceTotal } from '../utils/invoice-total';
import {
  addContractVersion, agreedEnd, businessDay, closeAfterHandover, contentHash, contractAudit, contractDay,
  contractParty, findContract, latestTerms, lockedContract, notifyContractParty, publishInitialTerms,
  recordEndDate, requireCurrent, requireTermsWrite, requireVersionOwner, termsEnabled, termsReadable,
  type ContractSnapshot,
} from '../services/contract-terms';

const key = z.string().trim().min(8).max(100);
const reason = z.string().trim().min(3).max(1000);
const proposal = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('TERMS'), clauses: editableClauses, reason }),
  z.strictObject({ kind: z.literal('RENEWAL'), endOn: date, reason }),
  z.strictObject({ kind: z.literal('TERMINATION'), endOn: date, reason }),
]);
const changeBody = z.strictObject({ baseVersionId: id, requestKey: key, proposal });
const decisionBody = z.strictObject({
  revision: z.number().int().positive(),
  action: z.enum(['APPROVE', 'REJECT', 'WITHDRAW']),
  note: z.string().trim().max(1000).default(''),
  documentRef: z.string().trim().min(3).max(200).optional(),
}).refine(input => input.action === 'APPROVE' || input.note.length >= 3, 'Vui lòng ghi lý do.');

const handoverBody = z.strictObject({
  versionId: id, requestKey: key, previousId: id.nullable(), kind: z.enum(['CHECK_IN', 'CHECK_OUT']),
  actualOn: date, condition: z.string().trim().min(3).max(2000),
  items: z.array(z.strictObject({ name: z.string().trim().min(1).max(150), quantity: z.number().int().min(1).max(1000),
    condition: z.string().trim().min(1).max(250) })).max(40),
  keys: z.string().trim().min(1).max(500),
  electricity: meter, water: meter,
});
const confirmationBody = z.strictObject({
  decision: z.enum(['CONFIRMED', 'DISPUTED']), note: z.string().trim().max(1000).default(''),
}).refine(input => input.decision === 'CONFIRMED' || input.note.length >= 3, 'Vui lòng nêu điểm chưa thống nhất.');

function checkEndProposal(input: Extract<z.infer<typeof proposal>, { endOn: string }>,
  contract: { startDate: Date; endDate: Date | null }) {
  const end = contract.endDate && contractDay(contract.endDate);
  const dateAllowed = input.endOn >= businessDay() && input.endOn > contractDay(contract.startDate);
  const matchesKind = input.kind === 'RENEWAL' ? !!end && input.endOn > end : !end || input.endOn < end;
  check(dateAllowed && matchesKind, 409, 'INVALID_CHANGE_DATE',
    input.kind === 'RENEWAL' ? 'Gia hạn phải kéo dài ngày kết thúc đã có.' : 'Ngày kết thúc theo thỏa thuận không hợp lệ.');
}

const handoverContent = (value: {
  versionId: string; kind: string; actualOn: string; condition: string; items: unknown; keys: string;
  electricity: string; water: string;
}) => ({
  versionId: value.versionId, kind: value.kind, actualOn: value.actualOn,
  condition: value.condition, items: value.items, keys: value.keys,
  electricity: new Prisma.Decimal(value.electricity).toString(), water: new Prisma.Decimal(value.water).toString(),
});

export function contractTermsRoutes(db: PrismaClient) {
  const r = Router();
  r.get('/terms-capabilities', (_req, res) => res.json({ data: { canPublish: termsEnabled() && res.locals.actor.role === 'host' } }));
  r.use('/:id', (_req, _res, next) => {
    check(termsReadable(), 404, 'CONTRACT_TERMS_UNAVAILABLE', 'Điều khoản theo phiên bản chưa khả dụng.');
    next();
  });

  r.get('/:id/terms', async (req, res) => {
    const actor = res.locals.actor, contractId = id.parse(req.params.id);
    const { contract, versions, changes, handovers } = await db.$transaction(async tx => {
      const contract = await findContract(tx, contractId, actor);
      const where = { contractId };
      const versions = await tx.contractVersion.findMany({ where, orderBy: { number: 'desc' }, include: {
        receipts: { select: { receivedAt: true } },
      } });
      if (actor.role === 'host') requireVersionOwner(contract, versions[0] ?? null);
      const [changes, handovers] = await Promise.all([
        tx.contractChangeRequest.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] }),
        tx.contractHandover.findMany({ where, orderBy: [{ createdAt: 'desc' }, { number: 'desc' }], include: { confirmations: true } }),
      ]);
      return { contract, versions, changes, handovers };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    const early = changes.find(item => item.kind === 'TERMINATION' && item.status === 'ACCEPTED');
    const endOn = agreedEnd(contract, early ?? null), today = businessDay();
    res.json({ data: { writable: termsEnabled(), endOn, today, versions, changes, handovers,
      lifecycle: !contract.active ? 'ENDED' : endOn && endOn <= today ? 'AWAITING_HANDOVER' :
        contractDay(contract.startDate) > today ? 'SCHEDULED' : 'ACTIVE' } });
  });

  r.post('/:id/versions', async (req, res) => {
    const input = contractTermsBody.parse(req.body), actor = res.locals.actor, contractId = id.parse(req.params.id);
    const data = await db.$transaction(async tx => {
      await lockedContract(tx, contractId, actor);
      return publishInitialTerms(tx, contractId, actor, input);
    });
    res.status(201).json({ data });
  });

  r.post('/:id/versions/:versionId/receipt', async (req, res) => {
    requireTermsWrite();
    const actor = res.locals.actor, contractId = id.parse(req.params.id), versionId = id.parse(req.params.versionId);
    check(actor.role === 'tenant' && actor.tenantId, 403, 'TENANT_REQUIRED', 'Chỉ người thuê được xác nhận đã nhận.');
    const { hash } = z.strictObject({ hash: z.string().regex(/^[a-f0-9]{64}$/) }).parse(req.body);
    const data = await db.$transaction(async tx => {
      const { contract } = await lockedContract(tx, contractId, actor);
      const version = await tx.contractVersion.findUnique({ where: { id_contractId: { id: versionId, contractId } } });
      check(version, 404, 'NOT_FOUND', 'Không tìm thấy phiên bản.');
      check(hash === version.contentHash, 409, 'STALE_CONTRACT_VERSION', 'Nội dung đã đổi. Hãy tải lại.');
      const existing = await tx.contractVersionReceipt.findUnique({ where: { versionId } });
      if (existing) return { receivedAt: existing.receivedAt };
      const saved = await tx.contractVersionReceipt.create({ data: { versionId, contractId, tenantId: contract.tenantId, actorId: actor.id } });
      await contractAudit(tx, actor.id, contractId, 'contract.version.received', { versionId, hash });
      await notifyContractParty(tx, contract, actor, `contract:${contractId}:received:${versionId}`,
        'Người thuê đã nhận bản điều khoản', 'Người thuê đã ghi nhận việc nhận bản điều khoản.');
      return { receivedAt: saved.receivedAt };
    });
    res.json({ data });
  });

  r.post('/:id/change-requests', async (req, res) => {
    requireTermsWrite();
    const actor = res.locals.actor, contractId = id.parse(req.params.id), input = changeBody.parse(req.body);
    const data = await db.$transaction(async tx => {
      const { contract, current } = await lockedContract(tx, contractId, actor);
      const existing = await tx.contractChangeRequest.findUnique({ where: { contractId_requestKey: { contractId, requestKey: input.requestKey } } });
      if (existing) {
        check(existing.proposedById === actor.id && existing.baseVersionId === input.baseVersionId &&
          contentHash(existing.proposal) === contentHash(input.proposal), 409, 'IDEMPOTENCY_CONFLICT', 'Mã gửi lại đã dùng cho đề nghị khác.');
        return existing;
      }
      check(contract.active, 409, 'CONTRACT_ENDED', 'Hợp đồng đã kết thúc.');
      const base = requireCurrent(current, input.baseVersionId);
      const open = await tx.contractChangeRequest.findFirst({ where: { contractId, status: { in: ['PENDING', 'ACCEPTED'] } }, select: { id: true } });
      check(!open, 409, 'REQUEST_PENDING', 'Hợp đồng đang có đề nghị chưa hoàn tất.');
      if (input.proposal.kind !== 'TERMS') checkEndProposal(input.proposal, contract);
      if (input.proposal.kind === 'TERMS') {
        const content = base.content as unknown as ContractSnapshot;
        const before = editableClauses.parse({
          useRules: content.clauses.useRules, assetCare: content.clauses.assetCare,
          repairs: content.clauses.repairs, handover: content.clauses.handover,
        });
        check(contentHash(before) !== contentHash(input.proposal.clauses), 400, 'NO_TERMS_CHANGE', 'Điều khoản đề nghị chưa có thay đổi.');
      }
      const row = await tx.contractChangeRequest.create({ data: { ...input, contractId,
        kind: input.proposal.kind, proposedById: actor.id, proposedBy: contractParty(actor) } });
      await contractAudit(tx, actor.id, contractId, 'contract.change.submitted', { changeId: row.id, kind: row.kind, baseVersionId: row.baseVersionId });
      await notifyContractParty(tx, contract, actor, `contract-change:${row.id}:submitted`,
        'Có đề nghị về hợp đồng', 'Mở hợp đồng để xem nội dung và phản hồi.');
      return row;
    });
    res.status(201).json({ data });
  });

  r.post('/:id/change-requests/:changeId/decision', async (req, res) => {
    requireTermsWrite();
    const actor = res.locals.actor, contractId = id.parse(req.params.id), changeId = id.parse(req.params.changeId);
    const input = decisionBody.parse(req.body);
    const data = await db.$transaction(async tx => {
      const { contract, current } = await lockedContract(tx, contractId, actor);
      const row = await tx.contractChangeRequest.findUnique({ where: { id_contractId: { id: changeId, contractId } } });
      check(row, 404, 'NOT_FOUND', 'Không tìm thấy đề nghị.');
      const isProposerParty = contractParty(actor) === row.proposedBy;
      check(input.action === 'WITHDRAW' ? isProposerParty && row.proposedById === actor.id : !isProposerParty,
        403, 'FORBIDDEN', 'Chỉ đúng bên của hợp đồng mới được thực hiện thao tác này.');
      const statuses = input.action === 'APPROVE' ? ['APPLIED', 'ACCEPTED'] : [input.action === 'REJECT' ? 'REJECTED' : 'WITHDRAWN'];
      const decidedRevision = row.revision - (row.kind === 'TERMINATION' && row.status === 'APPLIED' ? 2 : 1);
      if (statuses.includes(row.status) && decidedRevision === input.revision && row.decidedById === actor.id && row.decisionNote === input.note &&
        row.documentRef === (input.documentRef ?? null)) return row;
      check(contract.active && row.revision === input.revision && row.status === 'PENDING',
        409, 'STALE_CHANGE_REQUEST', 'Đề nghị đã thay đổi. Hãy tải lại.');
      const base = requireCurrent(current, row.baseVersionId);
      const change = proposal.parse(row.proposal);
      const now = new Date();
      let status: 'APPLIED' | 'ACCEPTED' | 'WITHDRAWN' | 'REJECTED' = input.action === 'REJECT' ? 'REJECTED' : 'WITHDRAWN';
      let versionId: string | undefined;
      if (input.action === 'APPROVE') {
        check(change.kind === 'TERMS' || input.documentRef, 409, 'DOCUMENT_REQUIRED',
          'Gia hạn hoặc chấm dứt theo thỏa thuận cần tham chiếu văn bản đã ký.');
        const snapshot = base.content as unknown as ContractSnapshot;
        if (change.kind !== 'TERMS') checkEndProposal(change, contract);
        if (change.kind === 'TERMINATION') status = 'ACCEPTED';
        else {
          status = 'APPLIED';
          if (change.kind === 'RENEWAL') {
            await recordEndDate(tx, contract, actor.id, change.endOn, change.reason);
            await tx.contract.update({ where: { id: contractId }, data: { endDate: new Date(change.endOn) } });
          }
          const next = change.kind === 'RENEWAL' ? { ...snapshot, endDate: change.endOn } :
            { ...snapshot, clauses: { ...snapshot.clauses, ...change.clauses } };
          versionId = (await addContractVersion(tx, contract, base, { ...next,
            documentRef: input.documentRef ?? snapshot.documentRef })).id;
        }
      }
      const changed = await tx.contractChangeRequest.update({ where: { id: row.id }, data: {
        status, revision: { increment: 1 }, decidedById: actor.id, decisionNote: input.note,
        documentRef: input.documentRef ?? null, decidedAt: now, appliedAt: status === 'APPLIED' ? now : null,
      } });
      await contractAudit(tx, actor.id, contractId, 'contract.change.' + status.toLowerCase(),
        { changeId, ...(versionId ? { versionId } : {}) });
      await notifyContractParty(tx, contract, actor, `contract-change:${row.id}:${status}`,
        'Đề nghị hợp đồng đã được phản hồi', 'Mở hợp đồng để xem kết quả.');
      return changed;
    });
    res.json({ data });
  });

  r.post('/:id/handovers', async (req, res) => {
    requireTermsWrite();
    const actor = res.locals.actor, contractId = id.parse(req.params.id), input = handoverBody.parse(req.body);
    const data = await db.$transaction(async tx => {
      const { contract, current } = await lockedContract(tx, contractId, actor);
      const existing = await tx.contractHandover.findUnique({ where: { contractId_requestKey: { contractId, requestKey: input.requestKey } } });
      if (existing) {
        check(existing.createdById === actor.id && contentHash(handoverContent(input)) === contentHash(handoverContent({
          ...existing, actualOn: contractDay(existing.actualOn), electricity: existing.electricity.toString(), water: existing.water.toString(),
        })), 409, 'IDEMPOTENCY_CONFLICT', 'Mã gửi lại đã dùng cho biên bản khác.');
        return existing;
      }
      check(contract.active, 409, 'CONTRACT_ENDED', 'Hợp đồng đã kết thúc.');
      requireCurrent(current, input.versionId);
      const prior = await tx.contractHandover.findFirst({
        where: { contractId, kind: input.kind }, orderBy: { number: 'desc' }, include: { confirmations: true },
      });
      check(input.previousId === (prior?.id ?? null), 409, 'STALE_HANDOVER', 'Biên bản đã đổi. Hãy tải lại.');
      check(prior?.confirmations.filter(row => row.decision === 'CONFIRMED').length !== 2,
        409, 'HANDOVER_COMPLETED', 'Hai bên đã hoàn tất biên bản này.');
      const tenancy = await tx.tenancy.findFirst({ where: { roomId: contract.roomId, tenantId: contract.tenantId, endedAt: null } });
      check(tenancy, 409, 'TENANCY_REQUIRED', 'Chưa có lượt lưu trú đang mở cho hợp đồng này.');
      check(input.actualOn >= contractDay(contract.startDate) && input.actualOn <= businessDay(),
        409, 'INVALID_HANDOVER_DATE', 'Ngày bàn giao thực tế phải từ ngày bắt đầu đến hôm nay.');
      const early = input.kind === 'CHECK_OUT' ? await tx.contractChangeRequest.findFirst({
        where: { contractId, kind: 'TERMINATION', status: 'ACCEPTED' },
      }) : null;
      if (input.kind === 'CHECK_OUT') {
        const end = agreedEnd(contract, early);
        check(end && input.actualOn >= end, 409, 'HANDOVER_NOT_DUE', 'Chưa đến ngày kết thúc đã thỏa thuận.');
      }
      const { versionId, kind, requestKey, condition, items, keys, electricity, water } = input;
      const row = await tx.contractHandover.create({ data: { versionId, kind, requestKey, condition, items, keys, electricity, water,
        actualOn: new Date(input.actualOn), contractId,
        roomId: contract.roomId, tenantId: contract.tenantId, tenancyId: tenancy.id, changeId: early?.id,
        createdById: actor.id, number: (prior?.number ?? 0) + 1,
      } });
      await contractAudit(tx, actor.id, contractId, 'contract.handover.submitted', { handoverId: row.id, kind: row.kind });
      await notifyContractParty(tx, contract, actor, `contract-handover:${row.id}:submitted`,
        'Có biên bản bàn giao', 'Mở hợp đồng để xem và phản hồi về biên bản.');
      return row;
    });
    res.status(201).json({ data });
  });

  r.post('/:id/handovers/:handoverId/confirmation', async (req, res) => {
    requireTermsWrite();
    const actor = res.locals.actor, contractId = id.parse(req.params.id), handoverId = id.parse(req.params.handoverId);
    const input = confirmationBody.parse(req.body), party = contractParty(actor);
    const data = await db.$transaction(async tx => {
      const { contract, current } = await lockedContract(tx, contractId, actor);
      const row = await tx.contractHandover.findFirst({ where: { id: handoverId, contractId }, include: { confirmations: true } });
      check(row, 404, 'NOT_FOUND', 'Không tìm thấy biên bản bàn giao.');
      const prior = row.confirmations.find(entry => entry.party === party);
      if (prior) {
        check(prior.actorId === actor.id && prior.decision === input.decision && prior.note === input.note,
          409, 'HANDOVER_ALREADY_REVIEWED', 'Bạn đã phản hồi. Hãy lập bản mới nếu cần điều chỉnh.');
        return prior;
      }
      check(contract.active, 409, 'CONTRACT_ENDED', 'Hợp đồng đã kết thúc.');
      const version = requireCurrent(current, row.versionId);
      const latest = await tx.contractHandover.findFirst({ where: { contractId, kind: row.kind },
        orderBy: { number: 'desc' }, select: { id: true } });
      check(latest?.id === row.id, 409, 'STALE_HANDOVER', 'Đã có bản bàn giao mới hơn.');
      const saved = await tx.contractHandoverConfirmation.create({ data: { ...input, handoverId, party, actorId: actor.id } });
      await contractAudit(tx, actor.id, contractId, 'contract.handover.' + input.decision.toLowerCase(), { handoverId, party });
      const bothConfirmed = input.decision === 'CONFIRMED' && row.confirmations.some(entry => entry.decision === 'CONFIRMED');
      if (bothConfirmed && row.kind === 'CHECK_OUT') await closeAfterHandover(tx, contract, version, row, actor);
      else await notifyContractParty(tx, contract, actor, `contract-handover:${row.id}:${party}`,
        'Biên bản bàn giao có phản hồi', 'Mở hợp đồng để xem phản hồi.');
      return saved;
    });
    res.json({ data });
  });

  r.get('/:id/settlement', async (req, res) => {
    const actor = res.locals.actor, contractId = id.parse(req.params.id);
    const q = pageQuery.parse(req.query), where = { contractId };
    const [rows, total] = await db.$transaction(async tx => {
      const contract = await findContract(tx, contractId, actor);
      if (actor.role === 'host') requireVersionOwner(contract, await latestTerms(tx, contract.id));
      return Promise.all([
        tx.invoice.findMany({ where, ...paging(q), orderBy: [{ period: 'desc' }, { id: 'asc' }], include: {
          payments: { where: { status: { in: ['pending', 'confirmed'] } },
            select: { id: true, amount: true, status: true, confirmedAt: true, method: true } },
        } }),
        tx.invoice.count({ where }),
      ]);
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
    const data = rows.map(row => {
      const amount = invoiceTotal(row), due = new Prisma.Decimal(amount);
      const confirmed = row.payments.filter(payment => payment.status === 'confirmed');
      const paid = confirmed.reduce((sum, payment) => sum.add(payment.amount), new Prisma.Decimal(0));
      const historicalPaid = row.status === 'paid' && !confirmed.length;
      return { id: row.id, period: row.period, status: row.status, dueDate: row.dueDate, amount,
        received: (historicalPaid ? due : paid).toFixed(2),
        outstanding: Prisma.Decimal.max(0, due.sub(historicalPaid ? due : paid)).toFixed(2),
        historicalPaid, payments: row.payments };
    });
    res.json({ data, pagination: { page: q.page, limit: q.limit, total, hasMore: q.page * q.limit < total }, disputeTracked: false });
  });
  return r;
}
