import { Router } from 'express';
import type { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { authenticate } from '../middlewares/auth';
import type { SessionStore } from '../services/sessions';
import { contractSigningAvailable, readSigning, recordSigning, respondToSigning } from '../services/contract-signing';
import { check } from '../utils/errors';
import { date, id, pageQuery } from '../validators';
import { tenancySigningAvailable } from './tenancy-signing';

const base = '/:contractId/signing-records';
const recordBody = z.strictObject({
  requestKey: id, expectedRevision: z.number().int().min(0).max(2147483646), expectedVersionId: id.nullable(),
  signedOn: date, signedStartOn: date, signedEndOn: date.nullable(),
  reference: z.string().trim().min(3).max(200), note: z.string().trim().max(1000).default(''),
  supersedeReason: z.string().trim().min(3).max(1000).nullable().default(null),
}).refine(body => body.signedEndOn === null || body.signedEndOn >= body.signedStartOn)
  .refine(body => body.expectedRevision === 0 ? body.supersedeReason === null : body.supersedeReason !== null);
const hash = z.string().regex(/^[0-9a-f]{64}$/);
const choiceBody = z.strictObject({
  choice: z.enum(['SIGNED', 'NOT_SIGNED']), requestKey: id, expectedRevision: z.number().int().min(0).max(2147483646),
  expectedVersionId: id.nullable(), expectedDeclineId: id.nullable().default(null),
});
const responseBody = z.discriminatedUnion('decision', [
  z.strictObject({ decision: z.literal('CONFIRMED'), declarationHash: hash, reason: z.null().default(null) }),
  z.strictObject({ decision: z.literal('DISPUTED'), declarationHash: hash, reason: z.string().trim().min(3).max(1000).default('Người thuê xác nhận chưa ký hợp đồng.') }),
]);

export function contractSigningRoutes(db: PrismaClient, sessions: SessionStore) {
  const router = Router();
  router.use(base, authenticate(db, sessions), async (req, _res, next) => {
    check(await contractSigningAvailable(db), 404, 'CONTRACT_SIGNING_UNAVAILABLE', 'Ghi nhận ký ngoài ứng dụng chưa khả dụng.');
    if (req.method === 'POST') {
      check(!await tenancySigningAvailable(db), 409, 'SIGNING_USE_TENANCY',
        'Hồ sơ này chỉ dùng để xem lịch sử. Mở phòng đang thuê để xác nhận ký.');
    }
    next();
  });
  router.get(base, async (req, res) => {
    const { page, limit } = pageQuery.parse(req.query);
    res.json({ data: await readSigning(db, id.parse(req.params.contractId), res.locals.actor, page, limit) });
  });
  router.post(base, async (req, res) => {
    const { data, replayed } = await recordSigning(db, id.parse(req.params.contractId), res.locals.actor, z.union([choiceBody, recordBody]).parse(req.body));
    res.status(replayed ? 200 : 201).json({ data });
  });
  router.post(base + '/:recordId/response', async (req, res) => {
    const data = await respondToSigning(db, id.parse(req.params.contractId), id.parse(req.params.recordId),
      res.locals.actor, responseBody.parse(req.body));
    res.json({ data });
  });
  return router;
}
