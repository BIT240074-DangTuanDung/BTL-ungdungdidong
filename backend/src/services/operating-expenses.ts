import { Prisma, type PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { date, id, money } from '../validators';
import { ApiError, check } from '../utils/errors';
import { businessDay, contentHash, contractDay } from './contract-terms';
import { financePeriod, type FinanceScope } from './revenue';

export const expenseFields = {
  title: z.string().trim().min(1).max(160),
  amount: money.refine(value => new Prisma.Decimal(value).gt(0), 'Số tiền chi phải lớn hơn 0.'),
  spentOn: date,
  category: z.enum(['OPERATING', 'REPAIR', 'OTHER']),
  propertyId: id,
  roomId: id.nullable().default(null),
  repairRequestId: id.nullable().default(null),
  note: z.string().trim().max(1000).default(''),
};
const details = z.strictObject(expenseFields);
type ExpenseDetails = z.infer<typeof details>;
export const expenseCreate = details.extend({ requestKey: z.string().regex(/^[a-z0-9_-]{8,100}$/i) });
const version = z.number().int().positive().max(2147483646);
export const expenseUpdate = details.extend({ version });
export const expenseDelete = z.strictObject({ version, confirmed: z.literal(true) });

const expenseSelect = {
  id: true, title: true, amount: true, spentOn: true, category: true, note: true, version: true,
  propertyId: true, roomId: true, repairRequestId: true,
  property: { select: { name: true } }, room: { select: { code: true } },
  repairRequest: { select: { id: true, description: true } },
} satisfies Prisma.OperatingExpenseSelect;
type Expense = Prisma.OperatingExpenseGetPayload<{ select: typeof expenseSelect }>;
const present = (row: Expense) => ({ ...row, spentOn: contractDay(row.spentOn), amount: row.amount.toFixed(2) });

export async function listExpenses(db: PrismaClient, ownerId: string, scope: FinanceScope, page: number) {
  const { expenseRange } = financePeriod(scope);
  const limit = 20;
  const rows = await db.operatingExpense.findMany({
    where: { deletedAt: null, property: { id: scope.propertyId, ownerId }, roomId: scope.roomId, spentOn: expenseRange },
    select: expenseSelect, orderBy: [{ spentOn: 'desc' }, { id: 'desc' }], skip: (page - 1) * limit, take: limit + 1,
  });
  return { items: rows.slice(0, limit).map(present), hasMore: rows.length > limit };
}

export async function expenseRepairs(db: PrismaClient, ownerId: string, roomId: string, page: number) {
  const room = await db.room.findFirst({ where: { id: roomId, property: { ownerId } }, select: { id: true } });
  check(room, 404, 'NOT_FOUND', 'Không tìm thấy phòng thuộc khu trọ của bạn.');
  const limit = 20;
  const rows = await db.repairRequest.findMany({
    where: { roomId, room: { property: { ownerId } }, status: { not: 'cancelled' },
      operatingExpenses: { none: { deletedAt: null } } },
    select: { id: true, description: true }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    skip: (page - 1) * limit, take: limit + 1,
  });
  return { items: rows.slice(0, limit), hasMore: rows.length > limit };
}

async function expenseData(tx: Prisma.TransactionClient, ownerId: string, input: ExpenseDetails, expenseId?: string) {
  const { propertyId, roomId, repairRequestId } = input;
  check(input.spentOn <= businessDay(), 400, 'FUTURE_EXPENSE', 'Ngày chi phải là hôm nay hoặc trước hôm nay.');
  const property = await tx.property.findFirst({ where: { id: propertyId, ownerId }, select: { id: true } });
  check(property, 404, 'NOT_FOUND', 'Không tìm thấy khu trọ thuộc quyền quản lý của bạn.');
  if (roomId) {
    const room = await tx.room.findFirst({ where: { id: roomId, propertyId }, select: { id: true } });
    check(room, 400, 'EXPENSE_ROOM_MISMATCH', 'Phòng đã chọn không thuộc khu trọ.');
  }
  if (repairRequestId) {
    check(roomId && input.category === 'REPAIR', 400, 'EXPENSE_REPAIR_SCOPE', 'Chọn loại chi phí sửa chữa và phòng trước khi chọn yêu cầu.');
    const repair = await tx.repairRequest.findFirst({ where: { id: repairRequestId, roomId }, select: { status: true } });
    check(repair, 400, 'EXPENSE_REPAIR_SCOPE', 'Yêu cầu sửa chữa không thuộc phòng đã chọn.');
    const previous = await tx.operatingExpense.findFirst({
      where: { repairRequestId, deletedAt: null }, select: { id: true },
    });
    check(!previous || previous.id === expenseId, 409, 'EXPENSE_REPAIR_EXISTS', 'Yêu cầu sửa chữa đã có khoản chi. Hãy sửa khoản đã ghi.');
    check(repair.status !== 'cancelled' || (previous && previous.id === expenseId), 409, 'EXPENSE_REPAIR_CANCELLED', 'Yêu cầu sửa chữa đã bị hủy.');
  }
  return { ...input, spentOn: new Date(input.spentOn) };
}

function writeExpenseError(error: unknown): never {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
    throw new ApiError(409, 'EXPENSE_REPAIR_EXISTS', 'Yêu cầu sửa chữa đã có khoản chi. Hãy tải lại.');
  }
  throw error;
}

export async function createExpense(db: PrismaClient, ownerId: string, { requestKey, ...input }: z.infer<typeof expenseCreate>) {
  return db.$transaction(async tx => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${'expense:' + ownerId + ':' + requestKey}, 0))::text`;
    const hash = contentHash({ ...input, amount: new Prisma.Decimal(input.amount).toFixed(2) });
    const prior = await tx.operatingExpense.findFirst({
      where: { createdById: ownerId, requestKey }, select: { id: true, requestHash: true },
    });
    if (prior) {
      check(prior.requestHash === hash, 409, 'EXPENSE_REQUEST_CHANGED', 'Yêu cầu này đã được dùng để lưu nội dung khác.');
      const row = await tx.operatingExpense.findFirst({
        where: { id: prior.id, deletedAt: null, property: { ownerId } }, select: expenseSelect,
      });
      check(row, 410, 'EXPENSE_UNAVAILABLE', 'Khoản chi trước đó đã được ghi nhận nhưng hiện không còn hiển thị.');
      return present(row);
    }
    const data = await expenseData(tx, ownerId, input);
    return present(await tx.operatingExpense.create({
      data: { ...data, createdById: ownerId, requestKey, requestHash: hash }, select: expenseSelect,
    }));
  }).catch(writeExpenseError);
}

function editable(ownerId: string, expenseId: string) {
  return { id: expenseId, deletedAt: null, property: { ownerId } } satisfies Prisma.OperatingExpenseWhereInput;
}

export async function updateExpense(db: PrismaClient, ownerId: string, expenseId: string, { version, ...input }: z.infer<typeof expenseUpdate>) {
  return db.$transaction(async tx => {
    const where = editable(ownerId, expenseId);
    const old = await tx.operatingExpense.findFirst({ where, select: { version: true } });
    check(old, 404, 'NOT_FOUND', 'Không tìm thấy khoản chi.');
    check(old.version === version, 409, 'EXPENSE_CHANGED', 'Khoản chi đã thay đổi. Hãy tải lại.');
    const data = await expenseData(tx, ownerId, input, expenseId);
    const changed = await tx.operatingExpense.updateMany({ where: { ...where, version }, data: { ...data, version: { increment: 1 } } });
    check(changed.count === 1, 409, 'EXPENSE_CHANGED', 'Khoản chi đã thay đổi. Hãy tải lại.');
    return present(await tx.operatingExpense.findUniqueOrThrow({ where: { id: expenseId }, select: expenseSelect }));
  }).catch(writeExpenseError);
}

export async function deleteExpense(db: PrismaClient, ownerId: string, expenseId: string, version: number) {
  const where = editable(ownerId, expenseId);
  const changed = await db.operatingExpense.updateMany({
    where: { ...where, version }, data: { deletedAt: new Date(), version: { increment: 1 } },
  });
  if (!changed.count) {
    const row = await db.operatingExpense.findFirst({ where, select: { id: true } });
    check(row, 404, 'NOT_FOUND', 'Không tìm thấy khoản chi.');
    throw new ApiError(409, 'EXPENSE_CHANGED', 'Khoản chi đã thay đổi. Hãy tải lại.');
  }
}

