import { createHmac, randomBytes } from 'node:crypto';
import { Prisma, type PrismaClient } from '@prisma/client';
import { check } from '../utils/errors';
import { contentHash } from './contract-terms';

export const replayOperations = ['property.create', 'campaign.create'] as const;
export type ReplayOperation = typeof replayOperations[number];
const uuid7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const retention = 30 * 86400000;
const clockSkew = 5 * 60000;

function hashingKeys() {
  if (process.env.REQUEST_REPLAY_ENABLED !== 'true') return null;
  const current = Number(process.env.REQUEST_REPLAY_WRITE_KEY);
  if (!Number.isSafeInteger(current) || current < 1 || current > 2147483647) return null;
  try {
    const keys: unknown = JSON.parse(process.env.REQUEST_REPLAY_KEYS ?? '{}');
    if (!keys || typeof keys !== 'object' || Array.isArray(keys)) return null;
    const byVersion = new Map<number, Buffer>();
    for (const [version, secret] of Object.entries(keys)) {
      if (/^[1-9][0-9]{0,9}$/.test(version) && Number(version) <= 2147483647 &&
          typeof secret === 'string' && /^[0-9a-f]{64}$/i.test(secret)) {
        byVersion.set(Number(version), Buffer.from(secret, 'hex'));
      }
    }
    return byVersion.has(current) ? { current, byVersion } : null;
  } catch { return null; }
}

export async function requestReplayAvailable(db: PrismaClient) {
  if (!hashingKeys()) return false;
  const [row] = await db.$queryRaw<{ ready: boolean }[]>`
    SELECT to_regclass('public."RequestReplay"') IS NOT NULL AS ready
  `;
  return row?.ready === true;
}

export function issueRequestKey(now = Date.now()) {
  const bytes = randomBytes(16);
  bytes.writeUIntBE(now, 0, 6);
  bytes[6] = (bytes[6] & 0x0f) | 0x70;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const h = bytes.toString('hex');
  return [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20)].join('-');
}

export function requestKeyExpiry(key: string, now = Date.now(), allowExpired = false) {
  check(uuid7.test(key), 400, 'INVALID_REQUEST_KEY', 'Mã thao tác không hợp lệ.');
  const createdAt = Number.parseInt(key.slice(0, 8) + key.slice(9, 13), 16);
  check(createdAt <= now + clockSkew, 400, 'INVALID_REQUEST_KEY', 'Thời điểm mã thao tác không hợp lệ.');
  check(allowExpired || createdAt + retention > now, 410, 'REQUEST_KEY_EXPIRED', 'Mã thao tác đã hết hạn. Hãy đối chiếu danh sách trước khi tạo lại.');
  return new Date(createdAt + retention);
}

type ReplayRow = { resourceId: string; httpStatus: number; requestHash: string; hashKeyVersion: number };
type ReadClient = Pick<Prisma.TransactionClient, '$queryRaw'>;
export async function findReplay(db: ReadClient, actorId: string, operation: ReplayOperation, key: string) {
  const [row] = await db.$queryRaw<ReplayRow[]>`
    SELECT "resourceId", "httpStatus", "requestHash", "hashKeyVersion"
    FROM public."RequestReplay"
    WHERE "actorId" = ${actorId}::uuid AND operation = ${operation} AND key = ${key}::uuid
  `;
  return row;
}

export async function inspectReplay(db: PrismaClient, actorId: string, operation: ReplayOperation, key: string) {
  const expiresAt = requestKeyExpiry(key, Date.now(), true);
  return db.$transaction(async tx => {
    await lockReplay(tx, actorId, operation, key);
    const result = await findReplay(tx, actorId, operation, key);
    return result ? { completed: true, resourceId: result.resourceId }
      : { completed: false, expired: expiresAt.getTime() <= Date.now() };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, timeout: 10000 });
}

async function lockReplay(tx: ReadClient, actorId: string, operation: ReplayOperation, key: string) {
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${JSON.stringify([actorId, operation, key])}, 0))::text`;
}

export async function createWithReplay<T extends { id: string }>(db: PrismaClient, input: {
  actorId: string; operation: ReplayOperation; key: string; body: unknown;
  authorize: (tx: Prisma.TransactionClient) => Promise<unknown>;
  write: (tx: Prisma.TransactionClient) => Promise<T>;
  read: (tx: Prisma.TransactionClient, resourceId: string) => Promise<T | null>;
}) {
  const config = hashingKeys();
  check(config && await requestReplayAvailable(db), 503, 'REQUEST_REPLAY_UNAVAILABLE', 'Chưa thể bảo đảm thao tác chỉ chạy một lần. Vui lòng thử lại sau.');
  const expiresAt = requestKeyExpiry(input.key);
  const { actorId, operation, key } = input;
  const scope = contentHash({ actorId, operation, key, version: 1, body: input.body });
  const digest = (version: number) => {
    const secret = config.byVersion.get(version);
    check(secret, 503, 'REQUEST_REPLAY_KEY_UNAVAILABLE', 'Chưa thể kiểm tra kết quả thao tác trước. Vui lòng thử lại sau.');
    return createHmac('sha256', secret).update(scope).digest('hex');
  };
  return db.$transaction(async tx => {
    await lockReplay(tx, actorId, operation, key);
    const [actor] = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM public."User" WHERE id = ${actorId}::uuid AND role = 'host' AND NOT disabled FOR SHARE
    `;
    check(actor, 403, 'FORBIDDEN', 'Tài khoản không còn quyền thực hiện thao tác.');
    await input.authorize(tx);
    requestKeyExpiry(key);
    const prior = await findReplay(tx, actorId, operation, key);
    if (prior) {
      check(prior.requestHash === digest(prior.hashKeyVersion), 409, 'IDEMPOTENCY_CONFLICT',
        'Mã thao tác đã được dùng với nội dung khác. Hãy kiểm tra kết quả trước khi tạo mới.');
      const resource = await input.read(tx, prior.resourceId);
      check(resource, 410, 'REQUEST_RESOURCE_UNAVAILABLE', 'Thao tác trước đã thành công nhưng dữ liệu không còn khả dụng.');
      return { data: resource, replayed: true };
    }
    const data = await input.write(tx);
    await tx.$executeRaw`
      INSERT INTO public."RequestReplay" ("actorId", operation, key, "requestHash", "hashKeyVersion", "resourceId", "httpStatus", "expiresAt")
      VALUES (${actorId}::uuid, ${operation}, ${key}::uuid, ${digest(config.current)}, ${config.current}, ${data.id}::uuid, 201, ${expiresAt})
    `;
    return { data, replayed: false };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted, timeout: 10000 });
}
