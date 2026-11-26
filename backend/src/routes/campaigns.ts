import { Router } from 'express';
import { CampaignStatus, Prisma, type Campaign, type PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { authenticate, type Actor } from '../middlewares/auth';
import { campaignsEnabled, homeListingCampaigns } from '../services/campaigns';
import { requireApprovedLandlord } from '../services/marketplace';
import type { SessionStore } from '../services/sessions';
import { check } from '../utils/errors';
import { id, money, pageQuery, paging } from '../validators';
import { createWithReplay } from '../services/request-replay';
import { maxDiscountPeriods } from '../services/promotion-periods';
import { advertisementContactBody, advertisementForResident, privateAdvertisementContact, sendAdvertisementContact } from '../services/advertisement-contacts';

const body = z.object({
  propertyId: id, roomId: id.nullable().default(null),
  kind: z.enum(['ADVERTISEMENT', 'PROMOTION']),
  title: z.string().trim().min(3).max(200),
  description: z.string().trim().min(3).max(2000),
  conditions: z.string().trim().max(2000).default(''),
  startsAt: z.iso.datetime({ offset: true }),
  endsAt: z.iso.datetime({ offset: true }),
  discountType: z.enum(['PERCENT', 'FIXED']).nullable().default(null),
  discountValue: money.nullable().default(null),
  discountPeriods: z.number().int().min(1).max(maxDiscountPeriods).optional(),
}).strict();
const versionBody = z.object({ version: z.number().int().positive() }).strict();
const decisionBody = versionBody.extend({
  status: z.enum(['APPROVED', 'REJECTED', 'HIDDEN']),
  reason: z.string().trim().max(2000).default(''),
}).refine(value => value.status === 'APPROVED' || value.reason.length >= 3);
const listQuery = pageQuery.extend({
  status: z.enum([...Object.values(CampaignStatus), 'EXPIRED']).optional(),
  q: z.string().trim().max(100).optional(),
});
const expirable = [CampaignStatus.APPROVED, CampaignStatus.PAUSED];
type Target = Pick<Campaign, 'propertyId' | 'roomId'>;

function values(input: z.infer<typeof body>) {
  const value = input.discountValue === null ? null : new Prisma.Decimal(input.discountValue);
  const startsAt = new Date(input.startsAt), endsAt = new Date(input.endsAt);
  check(startsAt < endsAt && endsAt > new Date(), 400, 'INVALID_CAMPAIGN_PERIOD', 'Thời gian kết thúc phải sau thời gian bắt đầu và còn hiệu lực.');
  check(input.kind === 'ADVERTISEMENT' ? !input.discountType && value === null :
    input.discountType && value?.gt(0) && (input.discountType === 'PERCENT' ? value.lt(100) : value.isInteger()),
    400, 'INVALID_CAMPAIGN_DISCOUNT', 'Nhập mức giảm hợp lệ. Số tiền cố định tính theo đồng và tỷ lệ phải nhỏ hơn 100%.');
  check(input.kind === 'PROMOTION' || !input.discountPeriods || input.discountPeriods === 1,
    400, 'INVALID_CAMPAIGN_PERIODS', 'Chỉ khuyến mãi giảm giá mới có số kỳ giảm.');
  return { ...input, startsAt, endsAt, discountValue: value, discountPeriods: input.discountPeriods ?? 1 };
}

async function checkTarget(tx: Prisma.TransactionClient, ownerId: string, target: Target) {
  const property = await tx.property.findFirst({
    where: { id: target.propertyId, ownerId, owner: { role: 'host', disabled: false, landlordProfile: { status: 'APPROVED' } } },
    select: { id: true },
  });
  check(property, 404, 'NOT_FOUND', 'Không tìm thấy khu trọ của bạn.');
  if (target.roomId) {
    const room = await tx.room.findFirst({ where: { id: target.roomId, propertyId: target.propertyId }, select: { id: true } });
    check(room, 404, 'NOT_FOUND', 'Không tìm thấy phòng trong khu trọ đã chọn.');
  }
}

function details(row: Campaign, now = new Date()) {
  return { ...row, effectiveStatus: expirable.some(status => status === row.status) && row.endsAt <= now ? 'EXPIRED' : row.status };
}

async function audit(tx: Prisma.TransactionClient, actor: Actor, action: string, row: Campaign, previous?: Campaign) {
  await tx.auditLog.create({ data: {
    entityType: 'Campaign', entityId: row.id, actorId: actor.id, action: 'campaign.' + action,
    details: {
      previousStatus: previous?.status ?? null, status: row.status, version: row.version, reason: row.decisionReason,
      snapshot: { title: row.title, description: row.description, conditions: row.conditions, kind: row.kind,
        propertyId: row.propertyId, roomId: row.roomId, startsAt: row.startsAt.toISOString(), endsAt: row.endsAt.toISOString(),
        discountType: row.discountType, discountValue: row.discountValue?.toString() ?? null, discountPeriods: row.discountPeriods },
    },
  } });
}

export function campaignRoutes(db: PrismaClient, sessions: SessionStore) {
  const root = Router();
  const auth = authenticate(db, sessions);
  root.get('/me/advertisements/:id', auth, async (req, res) => {
    res.json({ data: await advertisementForResident(db, res.locals.actor, id.parse(req.params.id)) });
  });
  root.post('/me/advertisements/:id/contact', auth, async (req, res) => {
    const data = await sendAdvertisementContact(db, res.locals.actor, id.parse(req.params.id), advertisementContactBody.parse(req.body));
    res.status(data.alreadySent ? 200 : 201).json({ data });
  });
  root.get('/landlord/advertisement-contacts/:id', auth, async (req, res) => {
    const notice = await privateAdvertisementContact(db, res.locals.actor, id.parse(req.params.id));
    check(notice, 404, 'NOT_FOUND', 'Không tìm thấy thông tin giới thiệu.');
    res.json({ data: notice });
  });
  root.get('/me/property-campaigns', authenticate(db, sessions), async (_req, res) => {
    const actor = res.locals.actor as Actor;
    check(actor.role === 'tenant', 403, 'FORBIDDEN', 'Chỉ người thuê được xem chương trình tại nơi đang ở.');
    if (!actor.tenantId || !campaignsEnabled()) { res.json({ data: [] }); return; }
    const now = new Date();
    const stays = await db.tenancy.findMany({
      where: { tenantId: actor.tenantId, endedAt: null, startedAt: { lte: now } },
      select: { room: { select: { property: { select: { id: true, ownerId: true } } } } },
    });
    res.json({ data: stays.length ? await homeListingCampaigns(db, now, true, stays.map(stay => stay.room.property)) : [] });
  });
  const register = (role: 'host' | 'admin') => {
    const r = Router();
    const whereFor = (actor: Actor): Prisma.CampaignWhereInput => role === 'host' ? { ownerId: actor.id } : {};
    const owned = async (db: Prisma.TransactionClient, actor: Actor, value: unknown) => {
      const row = await db.campaign.findFirst({ where: { id: id.parse(value), ...whereFor(actor) } });
      check(row, 404, 'NOT_FOUND', 'Không tìm thấy chương trình.');
      return row;
    };
    r.use(authenticate(db, sessions), (_req, res, next) => {
      check(campaignsEnabled(), 404, 'CAMPAIGNS_UNAVAILABLE', 'Chương trình chưa khả dụng.');
      check(res.locals.actor.role === role, 403, 'FORBIDDEN', 'Bạn không có quyền quản lý chương trình.');
      next();
    });
    r.get('/', async (req, res) => {
      const q = listQuery.parse(req.query), now = new Date();
      const where: Prisma.CampaignWhereInput = { ...whereFor(res.locals.actor) };
      if (q.q) where.title = { contains: q.q, mode: 'insensitive' };
      if (q.status === 'EXPIRED') {
        where.status = { in: expirable };
        where.endsAt = { lte: now };
      } else if (q.status) {
        where.status = q.status;
        if (expirable.some(status => status === q.status)) where.endsAt = { gt: now };
      }
      const [rows, total] = await Promise.all([
        db.campaign.findMany({ where, ...paging(q), orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
          include: { property: { select: { name: true } }, room: { select: { code: true } },
            ...(role === 'admin' ? { owner: { select: { fullName: true } } } : {}) } }),
        db.campaign.count({ where }),
      ]);
      res.json({ data: rows.map(row => details(row, now)), pagination: { page: q.page, limit: q.limit, total, hasMore: q.page * q.limit < total } });
    });
    r.get('/:id', async (req, res) => {
      const row = await owned(db, res.locals.actor, req.params.id);
      res.json({ data: details(row) });
    });
    r.get('/:id/history', async (req, res) => {
      const row = await owned(db, res.locals.actor, req.params.id), q = pageQuery.parse(req.query);
      const where = { entityType: 'Campaign', entityId: row.id };
      const [entries, total] = await Promise.all([
        db.auditLog.findMany({ where, ...paging(q), orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          select: { id: true, action: true, details: true, createdAt: true, actor: { select: { fullName: true } } } }),
        db.auditLog.count({ where }),
      ]);
      res.json({ data: entries, pagination: { page: q.page, limit: q.limit, total, hasMore: q.page * q.limit < total } });
    });
    const change = async (tx: Prisma.TransactionClient, actor: Actor, row: Campaign, version: number,
      data: Prisma.CampaignUpdateManyMutationInput & { propertyId?: string; roomId?: string | null }, action: string) => {
      const changed = await tx.campaign.updateMany({
        where: { id: row.id, status: row.status, version },
        data: { ...data, version: { increment: 1 } },
      });
      check(changed.count === 1, 409, 'STALE_VERSION', 'Chương trình đã thay đổi. Vui lòng tải lại.');
      const result = await tx.campaign.findUniqueOrThrow({ where: { id: row.id } });
      await audit(tx, actor, action, result, row);
      return details(result);
    };
    if (role === 'host') {
      r.post(['/', '/replay', '/save-for-review/replay'], async (req, res) => {
        const actor = res.locals.actor, payload = body.parse(req.body);
        const key = req.get('Idempotency-Key');
        const submit = req.path.startsWith('/save-for-review/');
        check(!/\/replay\/?$/i.test(req.path) || key, 400, 'INVALID_REQUEST_KEY', 'Cần mã thao tác để lưu chương trình.');
        const write = async (tx: Prisma.TransactionClient, input: ReturnType<typeof values>) => {
          await checkTarget(tx, actor.id, input);
          const row = await tx.campaign.create({ data: { ...input, ownerId: actor.id } });
          await audit(tx, actor, 'created', row);
          if (submit) {
            return change(tx, actor, row, row.version, { status: 'PENDING_REVIEW' }, 'submit');
          }
          return details(row);
        };
        if (key !== undefined) {
          const { data, replayed } = await createWithReplay(db, {
            actorId: actor.id, operation: 'campaign.create', key, body: submit ? { ...payload, submit: true } : payload,
            authorize: tx => requireApprovedLandlord(tx, actor),
            write: tx => write(tx, values(payload)),
            read: async (tx, id) => {
              const row = await tx.campaign.findFirst({ where: { id, ownerId: actor.id } });
              return row ? details(row) : null;
            },
          });
          res.setHeader('Idempotency-Replayed', String(replayed));
          res.status(201).json({ data });
          return;
        }
        const input = values(payload);
        const data = await db.$transaction(async tx => {
          await requireApprovedLandlord(tx, actor);
          return write(tx, input);
        });
        res.status(201).json({ data });
      });
      r.patch(['/:id', '/:id/save-for-review'], async (req, res) => {
        const actor = res.locals.actor, { version, ...raw } = body.extend(versionBody.shape).parse(req.body);
        const input = values(raw);
        const submit = /\/save-for-review\/?$/.test(req.path);
        const data = await db.$transaction(async tx => {
          await requireApprovedLandlord(tx, actor);
          const row = await owned(tx, actor, req.params.id);
          check(row.version === version, 409, 'STALE_VERSION', 'Chương trình đã thay đổi. Vui lòng tải lại.');
          check(row.status !== 'HIDDEN', 409, 'CAMPAIGN_HIDDEN', 'Chương trình đã bị Admin ẩn.');
          await checkTarget(tx, actor.id, input);
          if (!submit && row.title === input.title && row.description === input.description && row.conditions === input.conditions &&
            row.propertyId === input.propertyId && row.roomId === input.roomId && row.kind === input.kind &&
            row.startsAt.getTime() === input.startsAt.getTime() && row.endsAt.getTime() === input.endsAt.getTime() &&
            row.discountType === input.discountType && row.discountValue?.toString() === input.discountValue?.toString() &&
            (row.discountPeriods ?? 1) === input.discountPeriods) {
            return details(row);
          }
          return change(tx, actor, row, version, { ...input, status: submit ? 'PENDING_REVIEW' : 'DRAFT', approvedVersion: null, decisionReason: '' },
            submit ? 'submit' : 'edited');
        });
        res.json({ data });
      });
      const transitions = {
        submit: { from: ['DRAFT', 'REJECTED'], to: 'PENDING_REVIEW' },
        pause: { from: ['APPROVED'], to: 'PAUSED' },
        resume: { from: ['PAUSED'], to: 'APPROVED' },
      } satisfies Record<string, { from: CampaignStatus[]; to: CampaignStatus }>;
      for (const [action, transition] of Object.entries(transitions)) {
        r.post('/:id/' + action, async (req, res) => {
          const actor = res.locals.actor, { version } = versionBody.parse(req.body);
          const data = await db.$transaction(async tx => {
            await requireApprovedLandlord(tx, actor);
            const row = await owned(tx, actor, req.params.id);
            check(transition.from.some(status => status === row.status) && row.endsAt > new Date(), 409,
              'CAMPAIGN_STATE_CHANGED', 'Trạng thái chương trình đã thay đổi hoặc đã hết hạn.');
            if (action !== 'pause') await checkTarget(tx, row.ownerId, row);
            return change(tx, actor, row, version, { status: transition.to }, action);
          });
          res.json({ data });
        });
      }
    } else {
      r.post('/:id/decision', async (req, res) => {
        const actor = res.locals.actor, { status, version, reason } = decisionBody.parse(req.body);
        const data = await db.$transaction(async tx => {
          const row = await owned(tx, actor, req.params.id);
          const eligible = status === 'HIDDEN' ? row.status === 'APPROVED' || row.status === 'PAUSED' : row.status === 'PENDING_REVIEW';
          check(row.version === version && eligible, 409, 'STALE_VERSION', 'Chương trình đã được xử lý. Vui lòng tải lại.');
          if (status === 'APPROVED') {
            check(row.endsAt > new Date(), 409, 'CAMPAIGN_EXPIRED', 'Chương trình đã hết hạn.');
            await checkTarget(tx, row.ownerId, row);
          }
          return change(tx, actor, row, version, {
            status, decisionReason: reason,
            ...(status === 'APPROVED' ? { approvedVersion: version + 1 } : {}),
          }, status.toLowerCase());
        });
        res.json({ data });
      });
    }
    return r;
  };
  root.use('/landlord/campaigns', register('host'));
  root.use('/admin/campaigns', register('admin'));
  return root;
}
