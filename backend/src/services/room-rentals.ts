import { Prisma, type PrismaClient } from '@prisma/client';
import type { z } from 'zod';
import type { Actor } from '../middlewares/auth';
import { check } from '../utils/errors';
import { invoiceTotal } from '../utils/invoice-total';
import type { rentalInvoiceBody, roomRentalBody } from '../validators';
import { lockRoom, ownedRoom, type Db } from './access';
import { promotionSummary, promotionToCommit } from './campaigns';
import { businessDay } from './contract-terms';
import { invalidateRoomListings, marketplaceEnabled, requireApprovedLandlord } from './marketplace';
import { notify } from './notifications';
import { includesDiscountPeriod } from './promotion-periods';
import { defaultInvoiceDueDate } from './rental';
import { lockTenant } from './referrals';

export const roomRentalBilling = () => process.env.ROOM_RENTAL_BILLING === 'true';
const readCommitted = { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted };
const promotionFields = { select: promotionSummary };
const rentalDetails = {
  payer: { select: { startedAt: true, endedAt: true, tenant: { select: { fullName: true } } } },
  promotion: promotionFields,
  legacyPromotion: promotionFields,
} satisfies Prisma.RoomRentalInclude;

export async function rentalInvoiceContext(db: Db, roomId: string) {
  const row = await db.roomRental.findFirst({ where: { roomId, endedAt: null }, include: rentalDetails });
  const now = new Date();
  const today = businessDay(now);
  let message = 'Phòng chưa có hồ sơ thuê. Hãy xác nhận người thanh toán, ngày bắt đầu và giá thuê.';
  if (row) {
    message = row.payer.endedAt ? 'Người thanh toán đã chuyển đi. Hãy chọn người thanh toán mới.'
      : row.payer.startedAt > now || row.startDate.toISOString().slice(0, 10) > today ? 'Chờ đến ngày bắt đầu thuê.'
      : row.billingThrough && row.billingThrough.toISOString().slice(0, 10) < today ? 'Đã hết thời hạn tính tiền của hồ sơ thuê.'
      : '';
  }
  const rental = row ? {
    id: row.id, tenantId: row.payerTenantId, payerName: row.payer.tenant.fullName,
    startDate: row.startDate, billingThrough: row.billingThrough, monthlyRent: row.monthlyRent,
    payerDeparted: !!row.payer.endedAt, promotion: row.promotion ?? row.legacyPromotion,
  } : null;
  return { rental, canInvoice: !message, message };
}

export async function confirmRoomRental(db: PrismaClient, actor: Actor, roomId: string, input: z.infer<typeof roomRentalBody>) {
  return db.$transaction(async tx => {
    await ownedRoom(tx, actor, roomId);
    await lockRoom(tx, roomId);
    const room = await ownedRoom(tx, actor, roomId);
    if (marketplaceEnabled()) await requireApprovedLandlord(tx, actor);
    await lockTenant(tx, input.tenantId);
    const [existing, stay, reservation] = await Promise.all([
      tx.roomRental.findFirst({ where: { roomId, endedAt: null }, include: { payer: { select: { endedAt: true } } } }),
      tx.tenancy.findFirst({ where: { roomId, tenantId: input.tenantId, endedAt: null } }),
      tx.inquiry.findFirst({ where: { id: input.inquiryId, roomId, status: 'accepted', user: { tenantId: input.tenantId, disabled: false } },
        select: { id: true, userId: true } }),
    ]);
    check(!input.inquiryId || reservation, 409, 'RENTAL_REQUEST_MISMATCH', 'Yêu cầu thuê không khớp phòng và người được chọn.');
    const sameTerms = !!existing && existing.startDate.toISOString().slice(0, 10) === input.startDate && existing.monthlyRent.eq(input.monthlyRent);
    if (existing) {
      if (sameTerms && existing.payerTenantId === input.tenantId && !existing.payer.endedAt) return rentalInvoiceContext(tx, roomId);
      check(sameTerms && existing.payer.endedAt && stay, 409, 'RENTAL_ALREADY_OPEN', 'Phòng đã có hồ sơ thuê. Chỉ đổi người thanh toán khi người cũ đã chuyển đi, giữ nguyên điều kiện thuê.');
      await tx.roomRental.update({ where: { id: existing.id }, data: { payerTenancyId: stay.id, payerTenantId: stay.tenantId } });
      await tx.auditLog.create({ data: { actorId: actor.id, action: 'room_rental.payer_changed', entityType: 'RoomRental', entityId: existing.id,
        details: { roomId, previousPayer: existing.payerTenantId, newPayer: stay.tenantId } } });
      return rentalInvoiceContext(tx, roomId);
    }
    check((stay && room.status === 'occupied') || (reservation && room.status === 'reserved'), 409,
      'RENTAL_TENANCY_REQUIRED', 'Chọn thành viên đang lưu trú hoặc yêu cầu thuê đã được chấp nhận và giữ phòng.');
    check(stay || room.currentOccupantsCount < room.maxOccupants, 409, 'ROOM_FULL', 'Phòng đã đủ người ở.');
    if (!stay) {
      const count = await tx.tenancy.count({ where: { roomId, endedAt: null } });
      check(count < room.maxOccupants, 409, 'ROOM_FULL', 'Phòng đã đủ người ở.');
    }

    // An existing commitment is associated only with the same resident and the same agreed terms.
    const carried = await tx.promotionApplication.findMany({
      where: { committedAt: { not: null }, contract: { roomId, active: true }, carriedTo: null },
      select: { id: true, originalRent: true, contract: { select: { tenantId: true, startDate: true } } }, take: 2,
    });
    const legacy = carried[0];
    check(!legacy || (carried.length === 1 && legacy.contract?.tenantId === input.tenantId &&
      legacy.contract.startDate.toISOString().slice(0, 10) === input.startDate && legacy.originalRent.eq(input.monthlyRent)),
      409, 'RENTAL_PROMOTION_CONFLICT', 'Phòng có ưu đãi đã cam kết. Hãy kiểm tra lại người thanh toán, ngày bắt đầu và giá thuê đã chốt.');
    const promotion = !legacy && reservation ? await promotionToCommit(tx, reservation.id,
      { roomId, propertyId: room.propertyId, ownerId: actor.id }, input.monthlyRent, input.tenantId) : null;
    if (promotion) {
      const another = await tx.roomRental.findFirst({ where: { payerTenantId: input.tenantId, room: { property: { ownerId: actor.id } },
        OR: [{ promotion: { committedAt: { not: null } } }, { legacyPromotionId: { not: null } }] }, select: { id: true } });
      check(!another, 409, 'PROMOTION_ALREADY_USED', 'Người thuê đã có ưu đãi đã chốt của chủ trọ này.');
    }
    const payer = stay ?? await tx.tenancy.create({ data: { roomId, tenantId: input.tenantId, startedAt: new Date(input.startDate + 'T00:00:00+07:00') } });
    const rental = await tx.roomRental.create({ data: {
      roomId, payerTenancyId: payer.id, payerTenantId: payer.tenantId, startDate: new Date(input.startDate),
      monthlyRent: input.monthlyRent, legacyPromotionId: legacy?.id,
    } });
    if (promotion) {
      const committedAt = new Date();
      check(!promotion.endsAt || committedAt < promotion.endsAt, 409, 'PROMOTION_UNAVAILABLE', 'Ưu đãi vừa hết hiệu lực.');
      const changed = await tx.promotionApplication.updateMany({ where: { id: promotion.id, committedAt: null },
        data: { roomRentalId: rental.id, period: input.startDate.slice(0, 7), committedAt } });
      check(changed.count === 1, 409, 'PROMOTION_ALREADY_USED', 'Ưu đãi đã được sử dụng.');
    }
    await invalidateRoomListings(tx, roomId);
    const occupants = await tx.tenancy.count({ where: { roomId, endedAt: null } });
    await tx.room.update({ where: { id: roomId }, data: { status: 'occupied', listed: false,
      currentOccupantsCount: Math.max(occupants, room.currentOccupantsCount) } });
    await tx.auditLog.create({ data: { actorId: actor.id, action: 'room_rental.confirmed', entityType: 'RoomRental', entityId: rental.id,
      details: { roomId, payerTenancyId: payer.id, inquiryId: reservation?.id ?? null } } });
    const user = await tx.user.findFirst({ where: { tenantId: payer.tenantId, disabled: false }, select: { id: true } });
    if (user) await notify(tx, { userId: user.id, eventKey: `room-rental:${rental.id}:confirmed`, type: 'rental_request',
      title: 'Hồ sơ thuê phòng đã được xác nhận', body: `Chủ trọ đã xác nhận bạn thanh toán cho phòng ${room.code}.`, route: `/my-room/${roomId}` });
    return rentalInvoiceContext(tx, roomId);
  }, readCommitted);
}

const invoiceWithPromotion = { promotion: { select: { originalRent: true, discountAmount: true,
  application: { select: { title: true } } } } } satisfies Prisma.InvoiceInclude;

export async function createRentalInvoice(db: PrismaClient, actor: Actor, input: z.infer<typeof rentalInvoiceBody>) {
  return db.$transaction(async tx => {
    const source = await tx.roomRental.findFirst({ where: { id: input.roomRentalId, room: { property: { ownerId: actor.id } } }, select: { roomId: true } });
    check(actor.role === 'host' && source, 404, 'NOT_FOUND', 'Không tìm thấy hồ sơ thuê thuộc khu trọ của bạn.');
    await lockRoom(tx, source.roomId);
    const room = await ownedRoom(tx, actor, source.roomId);
    const dueDate = input.dueDate ? new Date(input.dueDate) : defaultInvoiceDueDate(input.period);
    const existing = await tx.invoice.findUnique({ where: { roomId_period: { roomId: room.id, period: input.period } }, include: invoiceWithPromotion });
    if (existing) {
      const numeric = ['electricityOld', 'electricityNew', 'waterOld', 'waterNew', 'other'] as const;
      check(existing.roomRentalId === input.roomRentalId && existing.dueDate.getTime() === dueDate.getTime() &&
        existing.otherNote === input.otherNote && numeric.every(key => existing[key].eq(input[key])),
        409, 'INVOICE_PERIOD_EXISTS', 'Phòng đã có hóa đơn cho kỳ này. Hãy kiểm tra danh sách hóa đơn.');
      return { ...existing, total: invoiceTotal(existing) };
    }
    const context = await rentalInvoiceContext(tx, room.id);
    check(context.canInvoice && context.rental?.id === input.roomRentalId, 409, 'RENTAL_NOT_BILLABLE', context.message || 'Hồ sơ thuê đã thay đổi.');
    const rental = context.rental;
    check(input.period >= rental.startDate.toISOString().slice(0, 7) &&
      (!rental.billingThrough || input.period <= rental.billingThrough.toISOString().slice(0, 7)),
      409, 'INVALID_PERIOD', 'Kỳ hóa đơn phải nằm trong thời gian thuê đã xác nhận.');
    const committed = await tx.promotionApplication.findFirst({ where: { committedAt: { not: null },
      OR: [{ roomRentalId: rental.id }, { carriedTo: { id: rental.id } }] } });
    const promotion = committed && includesDiscountPeriod(committed.period, committed.discountPeriods, input.period) ? committed : null;
    const invoice = await tx.invoice.create({ data: { ...input, dueDate, roomId: room.id, tenantId: rental.tenantId,
      rent: promotion ? promotion.originalRent.sub(promotion.discountAmount) : rental.monthlyRent,
      electricityRate: room.electricityRate, waterRate: room.waterRate } });
    if (!promotion) return { ...invoice, total: invoiceTotal(invoice), promotion: null };
    await tx.invoicePromotion.create({ data: { invoiceId: invoice.id, applicationId: promotion.id,
      originalRent: promotion.originalRent, discountAmount: promotion.discountAmount } });
    return { ...invoice, total: invoiceTotal(invoice), promotion: { originalRent: promotion.originalRent,
      discountAmount: promotion.discountAmount, application: { title: promotion.title } } };
  }, readCommitted);
}
