import { randomBytes } from 'node:crypto';
import { Router } from 'express';
import { Prisma, ReferralProgramStatus, ReferralStatus, type PrismaClient, type ReferralProgram } from '@prisma/client';
import { z } from 'zod';
import { authenticate } from '../middlewares/auth';
import { publishedListingScope, requireApprovedLandlord } from '../services/marketplace';
import { activeReferrer, eligibleProgramListing, lockReferral, lockReferralProgram, referralAudit,
  referralProgramActive, referralSettlementEnabled, referralsEnabled, verifyReferral, vietnamDay } from '../services/referrals';
import type { SessionStore } from '../services/sessions';
import { check } from '../utils/errors';
import { date, id, money, pageQuery, paging } from '../validators';

const programBody = z.object({
  propertyId: id, roomId: id.nullable().default(null),
  title: z.string().trim().min(3).max(200), conditions: z.string().trim().min(3).max(2000),
  rateType: z.enum(['FIXED', 'PERCENT']), rateValue: money,
  startsAt: z.iso.datetime({ offset: true }), endsAt: z.iso.datetime({ offset: true }),
}).strict();
const versionBody = z.object({ version: z.number().int().positive() }).strict();
const reasonField = z.string().trim().min(3).max(2000);
const programQuery = pageQuery.extend({ status: z.enum(ReferralProgramStatus).optional(), q: z.string().trim().max(100).optional() });
const referralQuery = pageQuery.extend({ status: z.enum(ReferralStatus).optional(), review: z.enum(['true', 'false']).optional(),
  q: z.string().trim().max(100).optional() });
const payoutBody = z.object({
  method: z.enum(['cash', 'bank_transfer']), paidOn: date,
  reference: z.string().trim().min(3).max(200), idempotencyKey: z.string().trim().min(16).max(100),
}).strict();
const ownerInfo = { property: { select: { name: true } }, room: { select: { code: true } },
  owner: { select: { fullName: true } } } as const;
const safePayout = { amount: true, paidOn: true } as const;

function programValues(input: z.infer<typeof programBody>) {
  const rateValue = new Prisma.Decimal(input.rateValue);
  const startsAt = new Date(input.startsAt), endsAt = new Date(input.endsAt);
  check(endsAt > startsAt && endsAt > new Date(), 400, 'REFERRAL_DATES_INVALID', 'Thời hạn chương trình không hợp lệ.');
  check(rateValue.gt(0) && (input.rateType === 'PERCENT' ? rateValue.lte(100) : rateValue.isInteger()),
    400, 'REFERRAL_RATE_INVALID', 'Mức hoa hồng không hợp lệ.');
  return { ...input, rateValue, startsAt, endsAt };
}

async function programTarget(tx: Prisma.TransactionClient, ownerId: string, input: { propertyId: string; roomId: string | null }) {
  const property = await tx.property.findFirst({ where: { id: input.propertyId, ownerId }, select: { id: true } });
  check(property, 404, 'NOT_FOUND', 'Không tìm thấy khu trọ của bạn.');
  if (!input.roomId) return;
  const room = await tx.room.findFirst({ where: { id: input.roomId, propertyId: input.propertyId }, select: { id: true } });
  check(room, 404, 'NOT_FOUND', 'Không tìm thấy phòng trong khu trọ này.');
}

async function publishable(tx: Prisma.TransactionClient, program: ReferralProgram) {
  const listing = program.endsAt > new Date() && await tx.roomListing.findFirst({
    where: eligibleProgramListing(program), select: { id: true },
  });
  check(listing, 409, 'REFERRAL_TARGET_UNAVAILABLE', 'Chương trình cần ít nhất một tin đang công khai và chưa hết hạn.');
}

function eligibleTenantPrograms(tenantId: string, now = new Date()): Prisma.ReferralProgramWhereInput {
  const day = new Date(vietnamDay(now)), listings = { some: publishedListingScope() };
  return {
    status: 'APPROVED', approvedVersion: { not: null }, startsAt: { lte: now }, endsAt: { gt: now },
    OR: [{ roomId: null, property: { rooms: { some: { listings } } } }, { room: { listings } }],
    owner: { disabled: false, landlordProfile: { status: 'APPROVED' }, properties: { some: { rooms: { some: { contracts: {
      some: { tenantId, active: true, startDate: { lte: day }, OR: [{ endDate: null }, { endDate: { gte: day } }] },
    } } } } } },
  };
}

async function auditProgram(tx: Prisma.TransactionClient, actorId: string, event: string, row: ReferralProgram) {
  await referralAudit(tx, actorId, 'program.' + event, 'ReferralProgram', row.id, {
    status: row.status, version: row.version, reason: row.reason, title: row.title, conditions: row.conditions,
    propertyId: row.propertyId, roomId: row.roomId, rateType: row.rateType, rateValue: row.rateValue.toString(),
    startsAt: row.startsAt.toISOString(), endsAt: row.endsAt.toISOString(),
  });
}

export function referralRoutes(db: PrismaClient, sessions: SessionStore) {
  const api = Router();
  const register = (role: 'host' | 'admin') => {
    const router = Router();
    router.use(['/referral-programs', '/referrals'], authenticate(db, sessions), (_req, res, next) => {
      check(referralSettlementEnabled(), 404, 'REFERRALS_UNAVAILABLE', 'Chương trình giới thiệu chưa khả dụng.');
      check(res.locals.actor.role === role, 403, 'FORBIDDEN', 'Bạn không có quyền truy cập.');
      next();
    });
    const scope = (ownerId: string) => role === 'host' ? { ownerId } : {};
    router.get('/referral-programs', async (req, res) => {
      const q = programQuery.parse(req.query);
      const where: Prisma.ReferralProgramWhereInput = { ...scope(res.locals.actor.id), status: q.status,
        ...(q.q ? { title: { contains: q.q, mode: 'insensitive' } } : {}) };
      const [data, total] = await Promise.all([
        db.referralProgram.findMany({ where, ...paging(q), orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }], include: ownerInfo }),
        db.referralProgram.count({ where }),
      ]);
      res.json({ data, pagination: { page: q.page, limit: q.limit, total, hasMore: q.page * q.limit < total } });
    });
    router.get('/referral-programs/:id', async (req, res) => {
      const data = await db.referralProgram.findFirst({ where: { id: id.parse(req.params.id), ...scope(res.locals.actor.id) }, include: ownerInfo });
      check(data, 404, 'NOT_FOUND', 'Không tìm thấy chương trình.');
      res.json({ data });
    });
    async function history(entityType: 'ReferralProgram' | 'Referral', entityId: string, q: z.infer<typeof pageQuery>) {
      const where = { entityType, entityId };
      const [data, total] = await Promise.all([
        db.auditLog.findMany({ where, ...paging(q), orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          select: { id: true, action: true, details: true, createdAt: true, actor: { select: { fullName: true } } } }),
        db.auditLog.count({ where }),
      ]);
      return { data, pagination: { page: q.page, limit: q.limit, total, hasMore: q.page * q.limit < total } };
    }
    router.get('/referral-programs/:id/history', async (req, res) => {
      const row = await db.referralProgram.findFirst({ where: { id: id.parse(req.params.id), ...scope(res.locals.actor.id) }, select: { id: true } });
      check(row, 404, 'NOT_FOUND', 'Không tìm thấy chương trình.');
      res.json(await history('ReferralProgram', row.id, pageQuery.parse(req.query)));
    });
    const findProgram = async (tx: Prisma.TransactionClient, programId: unknown, ownerId: string) => {
      const row = await tx.referralProgram.findFirst({ where: { id: id.parse(programId), ...scope(ownerId) } });
      check(row, 404, 'NOT_FOUND', 'Không tìm thấy chương trình.');
      return row;
    };
    const updateProgram = async (tx: Prisma.TransactionClient, row: ReferralProgram, actorId: string, version: number,
      input: Prisma.ReferralProgramUncheckedUpdateManyInput, event: string) => {
      const changed = await tx.referralProgram.updateMany({ where: { id: row.id, version, status: row.status },
        data: { ...input, version: { increment: 1 } } });
      check(changed.count, 409, 'STALE_VERSION', 'Chương trình đã thay đổi. Hãy tải lại.');
      const data = await tx.referralProgram.findUniqueOrThrow({ where: { id: row.id } });
      await auditProgram(tx, actorId, event, data);
      return data;
    };

    const referralDetails = { program: { select: { title: true } }, inquiry: { select: { room: { select: {
      code: true, property: { select: { name: true } },
    } } } }, referred: { select: { fullName: true } }, referrer: { select: { fullName: true } }, payout: true } as const;
    router.get('/referrals', async (req, res) => {
      const q = referralQuery.parse(req.query);
      const where: Prisma.ReferralWhereInput = { ...scope(res.locals.actor.id), status: q.status,
        reviewRequired: q.review === undefined ? undefined : q.review === 'true',
        ...(q.q ? { title: { contains: q.q, mode: 'insensitive' } } : {}) };
      const [data, total] = await Promise.all([
        db.referral.findMany({ where, ...paging(q), orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }], include: referralDetails }),
        db.referral.count({ where }),
      ]);
      res.json({ data, pagination: { page: q.page, limit: q.limit, total, hasMore: q.page * q.limit < total } });
    });
    router.get('/referrals/:id', async (req, res) => {
      const data = await db.referral.findFirst({ where: { id: id.parse(req.params.id), ...scope(res.locals.actor.id) }, include: referralDetails });
      check(data, 404, 'NOT_FOUND', 'Không tìm thấy lượt giới thiệu.');
      res.json({ data });
    });
    router.get('/referrals/:id/history', async (req, res) => {
      const row = await db.referral.findFirst({ where: { id: id.parse(req.params.id), ...scope(res.locals.actor.id) }, select: { id: true } });
      check(row, 404, 'NOT_FOUND', 'Không tìm thấy lượt giới thiệu.');
      res.json(await history('Referral', row.id, pageQuery.parse(req.query)));
    });
    const lockedReferral = async (tx: Prisma.TransactionClient, rawId: unknown, actorId: string) => {
      const row = await tx.referral.findFirst({ where: { id: id.parse(rawId), ...scope(actorId) }, select: { id: true } });
      check(row, 404, 'NOT_FOUND', 'Không tìm thấy lượt giới thiệu.');
      await lockReferral(tx, row.id);
      return tx.referral.findUniqueOrThrow({ where: { id: row.id }, include: { payout: true } });
    };

    if (role === 'host') {
      router.post('/referral-programs', async (req, res) => {
        check(referralsEnabled(), 409, 'REFERRALS_UNAVAILABLE', 'Đang tạm dừng chương trình mới.');
        const input = programValues(programBody.parse(req.body)), actor = res.locals.actor;
        const data = await db.$transaction(async tx => {
          await requireApprovedLandlord(tx, actor);
          await programTarget(tx, actor.id, input);
          const row = await tx.referralProgram.create({ data: { ...input, ownerId: actor.id } });
          await auditProgram(tx, actor.id, 'created', row);
          return row;
        });
        res.status(201).json({ data });
      });
      router.patch('/referral-programs/:id', async (req, res) => {
        check(referralsEnabled(), 409, 'REFERRALS_UNAVAILABLE', 'Đang tạm dừng thay đổi chương trình.');
        const { version, ...body } = programBody.extend(versionBody.shape).parse(req.body);
        const input = programValues(body), actor = res.locals.actor;
        const data = await db.$transaction(async tx => {
          await requireApprovedLandlord(tx, actor);
          const row = await findProgram(tx, req.params.id, actor.id);
          check(row.status !== 'HIDDEN', 409, 'REFERRAL_HIDDEN', 'Admin đã ẩn chương trình.');
          await programTarget(tx, actor.id, input);
          return updateProgram(tx, row, actor.id, version, { ...input, status: 'DRAFT', approvedVersion: null, reason: '' }, 'edited');
        });
        res.json({ data });
      });
      router.post('/referral-programs/:id/:action', async (req, res) => {
        const action = z.enum(['submit', 'pause', 'resume']).parse(req.params.action);
        const transitions = { submit: { from: ['DRAFT','REJECTED'], to: 'PENDING_REVIEW' },
          pause: { from: ['APPROVED'], to: 'PAUSED' }, resume: { from: ['PAUSED'], to: 'APPROVED' } } as const;
        check(action === 'pause' || referralsEnabled(), 409, 'REFERRALS_UNAVAILABLE', 'Chương trình đang tạm ngừng.');
        const { version } = versionBody.parse(req.body), actor = res.locals.actor;
        const data = await db.$transaction(async tx => {
          await requireApprovedLandlord(tx, actor);
          const row = await findProgram(tx, req.params.id, actor.id), transition = transitions[action];
          check(transition.from.some(status => status === row.status), 409, 'REFERRAL_STATE_CHANGED', 'Trạng thái đã thay đổi.');
          if (action !== 'pause') await publishable(tx, row);
          return updateProgram(tx, row, actor.id, version, { status: transition.to }, action);
        });
        res.json({ data });
      });
      router.post('/referrals/:id/verify', async (req, res) => {
        const actorId = res.locals.actor.id;
        const data = await db.$transaction(async tx => verifyReferral(tx, await lockedReferral(tx, req.params.id, actorId), actorId));
        res.json({ data });
      });
      router.post('/referrals/:id/payout', async (req, res) => {
        const form = payoutBody.parse(req.body), actorId = res.locals.actor.id;
        const data = await db.$transaction(async tx => {
          const row = await lockedReferral(tx, req.params.id, actorId);
          const paidOn = new Date(form.paidOn);
          if (row.payout) {
            const prior = row.payout;
            check(prior.method === form.method && prior.paidOn.getTime() === paidOn.getTime() && prior.reference === form.reference,
              409, 'REFERRAL_PAYOUT_CONFLICT', 'Đã xác nhận chi với thông tin khác.');
            return prior;
          }
          check(row.status === 'ELIGIBLE' && !row.reviewRequired && row.amount && row.eligibleAt,
            409, 'REFERRAL_NOT_PAYABLE', 'Hoa hồng chưa đủ điều kiện hoặc đang tạm giữ.');
          check(form.paidOn <= vietnamDay() && form.paidOn >= vietnamDay(row.eligibleAt), 400,
            'REFERRAL_PAYOUT_DATE_INVALID', 'Ngày chi phải từ ngày đủ điều kiện đến hôm nay.');
          const payout = await tx.referralPayout.create({ data: { ...form, paidOn, referralId: row.id, recordedById: actorId, amount: row.amount } });
          await tx.referral.update({ where: { id: row.id }, data: { status: 'PAID', version: { increment: 1 } } });
          await referralAudit(tx, actorId, 'paid', 'Referral', row.id, { amount: row.amount.toString(), method: form.method, paidOn: form.paidOn, reference: form.reference });
          return payout;
        });
        res.json({ data });
      });
    } else {
      router.post('/referral-programs/:id/decision', async (req, res) => {
        const { status, reason, version } = versionBody.extend({
          status: z.enum(['APPROVED','REJECTED','HIDDEN']), reason: z.string().trim().max(2000).default(''),
        }).refine(input => input.status === 'APPROVED' || input.reason.length >= 3).parse(req.body);
        const actorId = res.locals.actor.id;
        const data = await db.$transaction(async tx => {
          const row = await findProgram(tx, req.params.id, actorId);
          check(row.version === version && (status === 'HIDDEN' ? ['APPROVED','PAUSED'].includes(row.status) : row.status === 'PENDING_REVIEW'),
            409, 'STALE_VERSION', 'Chương trình đã được xử lý. Hãy tải lại.');
          if (status === 'APPROVED') {
            check(referralsEnabled(), 409, 'REFERRALS_UNAVAILABLE', 'Đang tạm dừng duyệt chương trình.');
            await publishable(tx, row);
          }
          return updateProgram(tx, row, actorId, version, {
            status, reason, ...(status === 'APPROVED' ? { approvedVersion: version + 1 } : {}),
          }, status.toLowerCase());
        });
        res.json({ data });
      });
      router.post('/referrals/:id/review', async (req, res) => {
        const input = versionBody.extend({ action: z.enum(['hold','clear','cancel']), reason: reasonField }).parse(req.body);
        const actorId = res.locals.actor.id;
        const data = await db.$transaction(async tx => {
          const row = await lockedReferral(tx, req.params.id, actorId);
          check(row.version === input.version && row.status !== 'CANCELLED', 409, 'STALE_VERSION', 'Hồ sơ đã thay đổi. Hãy tải lại.');
          check(input.action !== 'cancel' || (row.status !== 'PAID' && row.reviewRequired), 409,
            'REFERRAL_CANNOT_CANCEL', 'Chỉ hủy khoản chưa chi đang tạm giữ.');
          const updated = await tx.referral.update({ where: { id: row.id }, data: {
            reviewRequired: input.action === 'hold', version: { increment: 1 },
            ...(input.action === 'cancel' ? { status: 'CANCELLED' } : {}),
          } });
          await referralAudit(tx, actorId, 'review.' + input.action, 'Referral', row.id, { reason: input.reason, status: updated.status });
          return input.action === 'clear' ? verifyReferral(tx, updated, actorId) : updated;
        });
        res.json({ data });
      });
    }
    return router;
  };
  const tenant = Router();
  tenant.use(['/referral-programs', '/referral-codes', '/referrals'], authenticate(db, sessions), (_req, res, next) => {
    check(referralSettlementEnabled(), 404, 'REFERRALS_UNAVAILABLE', 'Chương trình giới thiệu chưa khả dụng.');
    check(res.locals.actor.role === 'tenant' && res.locals.actor.tenantId, 403, 'TENANT_REQUIRED', 'Chỉ người thuê được truy cập.');
    next();
  });
  tenant.get('/referral-programs', async (req, res) => {
    if (!referralsEnabled()) { res.json({ data: [] }); return; }
    const q = pageQuery.parse(req.query);
    const data = await db.referralProgram.findMany({ where: eligibleTenantPrograms(res.locals.actor.tenantId!),
      ...paging(q), orderBy: [{ endsAt: 'asc' }, { id: 'asc' }],
      select: { id: true, title: true, conditions: true, rateType: true, rateValue: true, endsAt: true } });
    res.json({ data });
  });
  tenant.get('/referral-codes', async (req, res) => {
    const q = pageQuery.parse(req.query), tenantId = res.locals.actor.tenantId!;
    const rows = await db.referralCode.findMany({ where: { referrerTenantId: tenantId }, ...paging(q),
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], select: { id: true, code: true, programId: true, revokedAt: true,
        program: { select: { title: true, endsAt: true, status: true } } } });
    const activeProgramIds = rows.filter(row => !row.revokedAt).map(row => row.programId);
    const eligible = referralsEnabled() && activeProgramIds.length ? await db.referralProgram.findMany({
      where: { id: { in: activeProgramIds }, ...eligibleTenantPrograms(tenantId) }, select: { id: true },
    }) : [];
    const usable = new Set(eligible.map(row => row.id));
    res.json({ data: rows.map(row => ({ ...row, usable: !row.revokedAt && usable.has(row.programId) })) });
  });
  tenant.post('/referral-codes', async (req, res) => {
    const { programId } = z.object({ programId: id }).strict().parse(req.body), actor = res.locals.actor, tenantId = actor.tenantId!;
    check(referralsEnabled(), 409, 'REFERRALS_UNAVAILABLE', 'Đang tạm dừng cấp mã.');
    const data = await db.$transaction(async tx => {
      await lockReferralProgram(tx, programId);
      const program = await tx.referralProgram.findUnique({ where: { id: programId } });
      check(program && referralProgramActive(program) && await activeReferrer(tx, tenantId, program.ownerId),
        409, 'REFERRAL_CODE_UNAVAILABLE', 'Bạn chưa đủ điều kiện nhận mã của chương trình này.');
      await publishable(tx, program);
      const where = { programId, referrerTenantId: tenantId, revokedAt: null };
      const existing = await tx.referralCode.findFirst({ where });
      if (existing) return existing;
      const created = await tx.referralCode.create({ data: { ...where, code: randomBytes(16).toString('hex').toUpperCase() } });
      await referralAudit(tx, actor.id, 'code.issued', 'ReferralCode', created.id, { programId });
      return created;
    });
    res.json({ data });
  });
  tenant.post('/referral-codes/:id/revoke', async (req, res) => {
    const where = { id: id.parse(req.params.id), referrerTenantId: res.locals.actor.tenantId! };
    await db.$transaction(async tx => {
      const code = await tx.referralCode.findFirst({ where, select: { programId: true } });
      check(code, 404, 'NOT_FOUND', 'Không tìm thấy mã giới thiệu.');
      await lockReferralProgram(tx, code.programId);
      const changed = await tx.referralCode.updateMany({ where: { ...where, revokedAt: null }, data: { revokedAt: new Date() } });
      if (changed.count) await referralAudit(tx, res.locals.actor.id, 'code.revoked', 'ReferralCode', where.id, { programId: code.programId });
    });
    res.sendStatus(204);
  });
  tenant.get('/referrals', async (req, res) => {
    const q = pageQuery.parse(req.query);
    const data = await db.referral.findMany({ where: { referrerTenantId: res.locals.actor.tenantId! }, ...paging(q),
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }], select: {
        id: true, title: true, status: true, reviewRequired: true, amount: true, createdAt: true, payout: { select: safePayout },
      } });
    res.json({ data });
  });
  api.use('/landlord', register('host'));
  api.use('/admin', register('admin'));
  api.use('/me', tenant);
  return api;
}
