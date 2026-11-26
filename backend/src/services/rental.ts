import { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";
import type { Actor } from "../middlewares/auth";
import { check } from "../utils/errors";
import { contractBody, invoiceBody } from "../validators";
import { lockRoom, ownedRoom } from "./access";
import { invalidateRoomListings, marketplaceEnabled, requireApprovedLandlord } from './marketplace';
import { notify } from "./notifications";
import { campaignBillingEnabled, promotionToCommit } from "./campaigns";
import { cancelUncommittedReferrals, lockTenant, referralAudit, referralSettlementEnabled, referralToCommit } from "./referrals";
import { invoiceTotal } from "../utils/invoice-total";
import { includesDiscountPeriod } from './promotion-periods';
import { publishInitialTerms, requireLegacyContract, requireTermsWrite } from "./contract-terms";
import { activationForContracts, ensureTenancySigning, notifyActivation, readSigningEvidence, signingLinked, tenancySigningAvailable } from './tenancy-activation';
export { invoiceTotal } from "../utils/invoice-total";
export const transactionOptions = {
  isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
};
export function defaultInvoiceDueDate(period: string) {
  const [year, month] = period.split('-').map(Number);
  return new Date(Date.UTC(year, month, 5));
}
// Call after locking the room. Keep other residents, including unlinked legacy occupants.
export async function releaseResident(tx: Prisma.TransactionClient, roomId: string, tenantId: string) {
  await tx.tenancy.updateMany({ where: { roomId, tenantId, endedAt: null }, data: { endedAt: new Date() } });
  const remaining = await tx.tenancy.count({ where: { roomId, endedAt: null } });
  const room = await tx.room.findUniqueOrThrow({ where: { id: roomId }, select: { currentOccupantsCount: true } });
  const count = Math.max(remaining, room.currentOccupantsCount - 1);
  if (process.env.ROOM_RENTAL_BILLING === 'true' && count === 0) {
    await tx.roomRental.updateMany({ where: { roomId, endedAt: null }, data: { endedAt: new Date() } });
  }
  await tx.room.update({ where: { id: roomId }, data: {
    currentOccupantsCount: count, status: count ? 'occupied' : 'vacant', listed: false,
  } });
}
export async function createContract(
  db: PrismaClient,
  actor: Actor,
  { inquiryId, terms, ...input }: z.infer<typeof contractBody>,
) {
  if (terms) requireTermsWrite();
  return db.$transaction(async (tx) => {
    if (marketplaceEnabled()) await requireApprovedLandlord(tx, actor);
    await lockRoom(tx, input.roomId);
    const room = await ownedRoom(tx, actor, input.roomId);
    if (referralSettlementEnabled() || campaignBillingEnabled()) await lockTenant(tx, input.tenantId);
    const existingTenancy = await tx.tenancy.findFirst({ where: { roomId: room.id, tenantId: input.tenantId, endedAt: null } });
    const useTenancySigning = await tenancySigningAvailable(tx);
    if (useTenancySigning || inquiryId) {
      const active = await tx.contract.findFirst({ where: { active: true, OR: [{ roomId: room.id }, { tenantId: input.tenantId }] }, select: { id: true } });
      check(!active, 409, 'ACTIVE_CONTRACT', 'Phòng hoặc người thuê đã có hợp đồng đang hiệu lực hoặc đang chờ hiệu lực.');
    }
    if (inquiryId) {
      check(room.status === 'reserved' || (room.status === 'occupied' && existingTenancy), 409, 'NOT_RESERVED', 'Phòng không còn được giữ chỗ hoặc người thuê chưa có lưu trú hợp lệ tại phòng.');
    }
    await invalidateRoomListings(tx, room.id);
    check(["vacant", "reserved"].includes(room.status) || (room.status === 'occupied' && existingTenancy));
    // An accepted inquiry is the consent/ownership bridge for a new tenant.
    const tenant = await tx.tenant.findFirst({
      where: {
        id: input.tenantId,
        OR: [
          { user: null, landlordLinks: { some: { ownerId: actor.id, archivedAt: null } } },
          {
            contracts: { some: { room: { property: { ownerId: actor.id } } } },
          },
          { tenancies: { some: { roomId: room.id, endedAt: null } } },
          {
            user: {
              inquiries: { some: { roomId: room.id, status: "accepted" } },
            },
          },
        ],
      },
    });
    check(
      tenant,
      404,
      "NOT_FOUND",
      "Chưa có người thuê đủ điều kiện cho phòng này. Hãy kiểm tra yêu cầu thuê hoặc liên kết lưu trú.",
    );
    const signer = useTenancySigning ? await tx.user.findFirst({
      where: { tenantId: tenant.id, role: 'tenant', disabled: false }, select: { id: true },
    }) : null;
    check(!useTenancySigning || signer, 409, 'SIGNING_ACCOUNT_REQUIRED',
      'Người đứng tên cần có tài khoản người thuê đang hoạt động để xác nhận ký.');
    let promotion = null;
    let referral = null;
    let linkedInquiryId: string | undefined;
    const requiresReservation = room.status === "reserved" || !!inquiryId;
    if (requiresReservation || ((campaignBillingEnabled() || referralSettlementEnabled()) && existingTenancy)) {
      const reservation = await tx.inquiry.findFirst({
        where: {
          id: inquiryId,
          roomId: room.id,
          status: "accepted",
          user: { tenantId: tenant.id },
          ...(!requiresReservation ? { OR: [
            ...(campaignBillingEnabled() ? [{ promotion: { isNot: null } }] : []),
            ...(referralSettlementEnabled() ? [{ referral: { is: { status: 'AWAITING_CONTRACT' as const } } }] : []),
          ] } : {}),
        },
      });
      check(
        reservation || !requiresReservation,
        409,
        "CONFLICT",
        "Yêu cầu chưa được chấp nhận hoặc không khớp với phòng và người thuê đang giữ chỗ.",
      );
      if (reservation) {
        linkedInquiryId = reservation.id;
        promotion = await promotionToCommit(tx, reservation.id, {
          roomId: room.id, propertyId: room.propertyId, ownerId: actor.id,
        }, input.monthlyRent, input.tenantId);
        referral = await referralToCommit(tx, reservation.id, {
          roomId: room.id, propertyId: room.propertyId, ownerId: actor.id,
        }, actor.id, tenant.id);
      }
    }
    if (!existingTenancy) {
      const residents = await tx.tenancy.count({ where: { roomId: room.id, endedAt: null } });
      check(Math.max(residents, room.currentOccupantsCount) < room.maxOccupants, 409, 'ROOM_FULL', 'Phòng đã đủ người ở.');
    }
    const contract = await tx.contract.create({
      data: {
        ...input,
        // Deposit collection is paused. Keep the legacy column at zero for compatibility.
        deposit: "0",
        startDate: new Date(input.startDate),
        endDate: input.endDate ? new Date(input.endDate) : null,
      },
    });
    if (promotion) {
      const committedAt = new Date();
      check(!promotion.endsAt || committedAt < promotion.endsAt, 409, 'PROMOTION_UNAVAILABLE', 'Ưu đãi vừa hết hiệu lực. Vui lòng kiểm tra lại.');
      const committed = await tx.promotionApplication.updateMany({
        where: { id: promotion.id, contractId: null },
        data: { contractId: contract.id, period: input.startDate.slice(0, 7), committedAt },
      });
      check(committed.count === 1, 409, 'PROMOTION_ALREADY_USED', 'Ưu đãi đã được sử dụng.');
    }
    if (referral) {
      const committedAt = new Date();
      if (committedAt >= referral.endsAt) {
        await cancelUncommittedReferrals(tx, actor.id, { id: linkedInquiryId! }, 'Chương trình vừa hết hạn.');
      } else {
        const saved = await tx.referral.updateMany({ where: { id: referral.id, contractId: null, status: 'AWAITING_CONTRACT' },
          data: { contractId: contract.id, committedAt, status: 'AWAITING_PAYMENT', version: { increment: 1 } } });
        if (saved.count) await referralAudit(tx, actor.id, 'committed', 'Referral', referral.id, { contractId: contract.id });
      }
    }
    if (existingTenancy && !useTenancySigning) {
      await tx.tenancy.update({ where: { id: existingTenancy.id }, data: { startedAt: contract.startDate } });
    }
    const startedAt = useTenancySigning ? new Date(input.startDate + 'T00:00:00+07:00') : contract.startDate;
    const stay = existingTenancy ?? await tx.tenancy.create({ data: { roomId: room.id, tenantId: tenant.id, startedAt } });
    const occupants = await tx.tenancy.count({ where: { roomId: room.id, endedAt: null } });
    await tx.room.update({
      where: { id: room.id },
      data: { status: "occupied", listed: false, currentOccupantsCount: Math.max(room.currentOccupantsCount, occupants) },
    });
    if (terms) await publishInitialTerms(tx, contract.id, actor, terms);
    if (signer) {
      await ensureTenancySigning(tx, { roomId: room.id, tenantId: tenant.id, tenancyId: stay.id, ownerId: actor.id, signerId: signer.id });
      const evidence = (await readSigningEvidence(tx, [room.id])).find(item => item.tenancyId === stay.id && item.signerId === signer.id);
      check(evidence && !evidence.previousContract, 409, 'SIGNING_CONTEXT_CONFLICT',
        'Lượt lưu trú đã gắn với hợp đồng khác. Cần đối chiếu trước khi lập hồ sơ mới.');
      await tx.auditLog.create({ data: { entityType: 'Contract', entityId: contract.id, action: signingLinked, actorId: actor.id,
        details: { signingId: evidence.id, tenancyId: stay.id } } });
      await notifyActivation(tx, contract, evidence);
    }
    return contract;
  }, transactionOptions);
}
export async function endContract(
  db: PrismaClient,
  actor: Actor,
  contractId: string,
  endDate: string,
  reason: string,
) {
  return db.$transaction(async (tx) => {
    const contract = await tx.contract.findFirst({
      where: { id: contractId, room: { property: { ownerId: actor.id } } },
    });
    check(
      actor.role === "host" && contract,
      404,
      "NOT_FOUND",
      "Không tìm thấy hợp đồng thuộc khu trọ của bạn.",
    );
    await lockRoom(tx, contract.roomId);
    await requireLegacyContract(tx, contractId);
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
    check(endDate <= today, 409, "END_DATE_IN_FUTURE", "Ngày kết thúc chưa đến. Chỉ ghi nhận sau khi người thuê đã bàn giao phòng.");
    check(
      contract.active && endDate > contract.startDate.toISOString().slice(0, 10),
      409,
      "CONTRACT_NOT_ENDABLE",
      "Hợp đồng đã kết thúc hoặc ngày kết thúc chưa hợp lệ.",
    );
    check(!contract.endDate || endDate === contract.endDate.toISOString().slice(0, 10),
      409, "END_DATE_CHANGE_NOT_SUPPORTED", "Ngày kết thúc phải đúng ngày đã thỏa thuận trong hợp đồng.");
    const changed = await tx.contract.updateMany({
      where: { id: contractId, active: true },
      data: { active: false, endDate: new Date(endDate) },
    });
    check(changed.count === 1, 409, "CONTRACT_ENDED", "Hợp đồng đã được xử lý. Hãy tải lại.");
    await tx.rentalRequest.updateMany({ where: { contractId, status: "pending" }, data: { status: "cancelled" } });
    await releaseResident(tx, contract.roomId, contract.tenantId);
    await tx.inquiry.updateMany({
      where: {
        roomId: contract.roomId,
        status: "accepted",
        user: { tenantId: contract.tenantId },
      },
      data: { status: "cancelled" },
    });
    await tx.auditLog.create({ data: {
      actorId: actor.id, entityType: "Contract", entityId: contractId, action: "contract.ended",
      details: { reason, endDate, previousEndDate: contract.endDate?.toISOString().slice(0, 10) ?? null },
    } });
    const tenant = await tx.tenant.findUnique({ where: { id: contract.tenantId }, select: { user: { select: { id: true } } } });
    if (tenant?.user) await notify(tx, {
      userId: tenant.user.id, eventKey: `contract:${contractId}:ended`, type: "contract",
      title: "Hợp đồng thuê đã kết thúc", body: `Ngày kết thúc: ${endDate}. Lý do: ${reason}`,
      route: `/contract/${contractId}`,
    });
    return tx.contract.findUniqueOrThrow({ where: { id: contractId } });
  }, transactionOptions);
}
export async function createInvoice(
  db: PrismaClient,
  actor: Actor,
  input: z.infer<typeof invoiceBody>,
  reconcile = false,
) {
  return db.$transaction(async (tx) => {
    const contractQuery = {
      where: {
        id: input.contractId,
        room: { property: { ownerId: actor.id } },
      },
      include: { room: true as const },
    };
    let contract = await tx.contract.findFirst(contractQuery);
    check(
      actor.role === "host" && contract,
      404,
      "NOT_FOUND",
      "Không tìm thấy hợp đồng của phòng bạn quản lý.",
    );
    await lockRoom(tx, contract.roomId);
    const dueDate = input.dueDate ? new Date(input.dueDate) : defaultInvoiceDueDate(input.period);
    if (reconcile) {
      const latest = await tx.contract.findFirst(contractQuery);
      check(latest?.roomId === contract.roomId, 404, "NOT_FOUND", "Không tìm thấy hợp đồng của phòng bạn quản lý.");
      contract = latest;
      const existing = await tx.invoice.findUnique({
        where: { roomId_period: { roomId: contract.roomId, period: input.period } },
        ...(campaignBillingEnabled() ? { include: { promotion: { select: {
          originalRent: true, discountAmount: true, application: { select: { title: true } },
        } } } } : {}),
      });
      if (existing) {
        const numeric = ['electricityOld', 'electricityNew', 'waterOld', 'waterNew', 'other'] as const;
        check(existing.contractId === contract.id && existing.dueDate.getTime() === dueDate.getTime() &&
          existing.otherNote === input.otherNote && numeric.every(key => existing[key].eq(input[key])),
          409, 'INVOICE_PERIOD_EXISTS', 'Phòng đã có hóa đơn kỳ này với nội dung khác. Hãy kiểm tra danh sách hóa đơn.');
        return { ...existing, total: invoiceTotal(existing) };
      }
    }
    const start = contract.startDate.toISOString().slice(0, 7),
      end = contract.endDate?.toISOString().slice(0, 7);
    check(
      input.period >= start && (!end || input.period <= end),
      409,
      "INVALID_PERIOD",
      "Kỳ hóa đơn phải nằm trong thời gian của hợp đồng.",
    );
    if (process.env.TENANCY_SIGNING_ENABLED === 'true') {
      const [{ activation }] = await activationForContracts(tx, [contract]);
      check(activation.canInvoice, 409, 'CONTRACT_NOT_EFFECTIVE', activation.message);
    }
    // Billing an existing commitment is independent of whether intake is enabled.
    const committed = await tx.promotionApplication.findFirst({
      where: { contractId: contract.id, committedAt: { not: null } },
    });
    const promotion = committed && includesDiscountPeriod(committed.period, committed.discountPeriods ?? 1, input.period)
      ? committed : null;
    const invoice = await tx.invoice.create({
      data: {
        ...input,
        dueDate,
        roomId: contract.roomId,
        tenantId: contract.tenantId,
        rent: promotion ? promotion.originalRent.sub(promotion.discountAmount) : contract.monthlyRent,
        electricityRate: contract.room.electricityRate,
        waterRate: contract.room.waterRate,
      },
    });
    if (!promotion) return { ...invoice, total: invoiceTotal(invoice) };
    const discount = await tx.invoicePromotion.create({ data: {
      invoiceId: invoice.id, applicationId: promotion.id,
      originalRent: promotion.originalRent, discountAmount: promotion.discountAmount,
    } });
    return { ...invoice, total: invoiceTotal(invoice), promotion: {
      originalRent: discount.originalRent, discountAmount: discount.discountAmount, application: { title: promotion.title },
    } };
  }, reconcile ? { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted } : transactionOptions);
}
