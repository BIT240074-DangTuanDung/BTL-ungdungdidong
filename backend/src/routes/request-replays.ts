import { Router } from 'express';
import type { PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { hostOnly } from '../middlewares/auth';
import { inspectReplay, issueRequestKey, replayOperations, requestReplayAvailable } from '../services/request-replay';
import { check } from '../utils/errors';

export function requestReplayRoutes(db: PrismaClient) {
  const router = Router();
  router.use(hostOnly, async (_req, _res, next) => {
    check(await requestReplayAvailable(db), 503, 'REQUEST_REPLAY_UNAVAILABLE', 'Chưa thể kiểm tra thao tác trên máy chủ.');
    next();
  });
  router.get('/key', (_req, res) => {
    res.json({ data: { key: issueRequestKey() } });
  });
  router.get('/:operation/:key', async (req, res) => {
    const operation = z.enum(replayOperations).parse(req.params.operation);
    const key = z.string().parse(req.params.key);
    res.json({ data: await inspectReplay(db, res.locals.actor.id, operation, key) });
  });
  return router;
}
