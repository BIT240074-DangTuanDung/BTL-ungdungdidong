import { Prisma, type Campaign } from '@prisma/client';
import type { Db } from './access';
import { marketplaceEnabled, publishedListingScope, publicListingSelect } from './marketplace';
import { check } from '../utils/errors';

export const campaignBillingEnabled = () =>
  process.env.CAMPAIGN_MODE === 'enabled' || process.env.CAMPAIGN_MODE === 'billing';
export const campaignsEnabled = () =>
  process.env.CAMPAIGN_MODE === 'enabled' && marketplaceEnabled();

type Discount = Pick<Campaign, 'kind' | 'discountType' | 'discountValue'>;
type ListingTarget = { roomId: string; propertyId: string; ownerId: string };
// DECIMAL(18,2) times a two-decimal percentage can have 22 significant digits.
const DiscountDecimal = Prisma.Decimal.clone({ precision: 32 });

export function rentDiscount(campaign: Discount, rent: Prisma.Decimal) {
  if (campaign.kind !== 'PROMOTION' || !campaign.discountType || !campaign.discountValue) return null;
  const value = campaign.discountValue;
  if (!value.isFinite() || !value.gt(0) || !rent.isFinite()) return null;
  if (campaign.discountType === 'PERCENT' && value.gte(100)) return null;
  const amount = (campaign.discountType === 'PERCENT' ? new DiscountDecimal(rent).mul(value).div(100) : value).floor();
  return amount.gt(0) && rent.sub(amount).gte(1) ? amount : null;
}

function activeAt(campaign: Campaign, now: Date) {
  return campaign.status === 'APPROVED' && campaign.approvedVersion !== null &&
    campaign.startsAt <= now && now < campaign.endsAt;
}

function targetMatches(campaign: Campaign, target: ListingTarget) {
  return campaign.ownerId === target.ownerId && campaign.propertyId === target.propertyId &&
    (!campaign.roomId || campaign.roomId === target.roomId);
}

function currentCampaigns(now: Date): Prisma.CampaignWhereInput {
  return { status: 'APPROVED', approvedVersion: { not: null }, startsAt: { lte: now }, endsAt: { gt: now } };
}

export function publicPropertyScope(now = new Date()): Prisma.PropertyWhereInput {
  return {
    owner: { role: 'host', disabled: false, landlordProfile: { status: 'APPROVED' } },
    OR: [{ rooms: { some: { listings: { some: publishedListingScope(now) } } } },
      ...(campaignsEnabled() ? [{ campaigns: { some: { ...currentCampaigns(now), kind: 'ADVERTISEMENT' as const } } }] : [])],
  };
}

function campaignMetadata(row: Campaign) {
  return {
    id: row.id, approvedVersion: row.approvedVersion, kind: row.kind, title: row.title,
    description: row.description, conditions: row.conditions, startsAt: row.startsAt, endsAt: row.endsAt,
    discountType: row.discountType, discountValue: row.discountValue,
  };
}

function publicOffer(row: Campaign, price: Prisma.Decimal, now: Date) {
  if (!activeAt(row, now)) return null;
  const reduction = rentDiscount(row, price);
  if (row.kind === 'PROMOTION' && !reduction) return null;
  const periods = row.discountPeriods ?? 1;
  return {
    ...campaignMetadata(row),
    originalRent: price, discountAmount: reduction,
    firstMonthRent: reduction ? price.sub(reduction) : null,
    discountPeriods: row.kind === 'PROMOTION' ? periods : null,
    estimatedSavings: reduction ? new DiscountDecimal(reduction).mul(periods) : null,
  };
}

export async function publicCampaigns(db: Db, listing: {
  price: Prisma.Decimal;
  roomId: string;
  room: { propertyId: string; property: { owner: { id: string } } };
}, now: Date) {
  if (!campaignsEnabled()) return [];
  const rows = await db.campaign.findMany({
    where: {
      ...currentCampaigns(now),
      ownerId: listing.room.property.owner.id, propertyId: listing.room.propertyId,
      OR: [{ roomId: null }, { roomId: listing.roomId }],
    },
    orderBy: [{ endsAt: 'asc' }, { id: 'asc' }],
  });
  return rows.flatMap(row => {
    const offer = publicOffer(row, listing.price, now);
    return offer ? [offer] : [];
  });
}

export async function isNewPromotionTenant(db: Db, tenantId: string, ownerId: string,
  currentStay?: { roomId: string; since: Date }) {
  const room = { property: { ownerId } };
  const [contract, tenancy] = await Promise.all([
    db.contract.findFirst({ where: { tenantId, room }, select: { id: true } }),
    db.tenancy.findFirst({
      where: { tenantId, room, startedAt: { lte: new Date() },
        ...(currentStay && { NOT: { roomId: currentStay.roomId, startedAt: { gte: currentStay.since }, endedAt: null } }) },
      select: { id: true },
    }),
  ]);
  return !contract && !tenancy;
}

export async function bestPromotionForListing(db: Db, listingId: string, tenantId: string) {
  const now = new Date();
  const listing = await db.roomListing.findFirst({ where: { ...publishedListingScope(now), id: listingId },
    select: { price: true, roomId: true, room: { select: { propertyId: true, property: { select: { owner: { select: { id: true } } } } } } } });
  check(listing, 404, 'LISTING_UNAVAILABLE', 'Tin đã thay đổi hoặc ngừng nhận yêu cầu.');
  const offers = campaignsEnabled() && await isNewPromotionTenant(db, tenantId, listing.room.property.owner.id)
    ? await publicCampaigns(db, listing, now) : [];
  const best = offers.reduce<typeof offers[number] | null>((current, offer) => {
    if (!offer.estimatedSavings) return current;
    return !current?.estimatedSavings || offer.estimatedSavings.gt(current.estimatedSavings) ? offer : current;
  }, null);
  return { roomId: listing.roomId, promotion: best };
}

const advertisementProperty = { select: { id: true, name: true, address: true, ownerId: true,
  owner: { select: { landlordProfile: { select: { publicPhone: true } } } } } } as const;

function visibleAdvertisements(now: Date): Prisma.CampaignWhereInput {
  return {
    ...currentCampaigns(now), kind: 'ADVERTISEMENT',
    owner: { role: 'host', disabled: false, landlordProfile: { status: 'APPROVED' } },
  };
}

function advertisementDto(row: Campaign & { property: Prisma.PropertyGetPayload<typeof advertisementProperty> }) {
  const { id, name, address, ownerId, owner } = row.property;
  if (ownerId !== row.ownerId) return null;
  return {
    property: { id, name, address, publicPhone: owner.landlordProfile?.publicPhone ?? null },
    campaign: { ...campaignMetadata(row), kind: 'ADVERTISEMENT' as const,
      originalRent: null, discountAmount: null, firstMonthRent: null },
  };
}

export async function publicAdvertisement(db: Db, id: string, now = new Date()) {
  if (!campaignsEnabled()) return null;
  const row = await db.campaign.findFirst({
    where: { ...visibleAdvertisements(now), id }, include: { property: advertisementProperty },
  });
  return row && advertisementDto(row);
}

export async function homeListingCampaigns(db: Db, now = new Date(), propertyAds = false,
  residentProperties?: { id: string; ownerId: string }[]) {
  if (!campaignsEnabled()) return [];
  const scope = publishedListingScope(now);
  const eligibleRoom = { listings: { some: scope } };
  const selection: Prisma.CampaignWhereInput = {
    ...currentCampaigns(now),
    ...(residentProperties && { ownerId: { in: residentProperties.map(row => row.ownerId) } }),
    OR: [
      { roomId: null, property: { rooms: { some: eligibleRoom } } },
      { roomId: { not: null }, room: { is: eligibleRoom } },
    ],
  };
  const kinds = propertyAds ? ['PROMOTION'] as const : ['PROMOTION', 'ADVERTISEMENT'] as const;
  const orderBy = [{ endsAt: 'asc' }, { id: 'asc' }] satisfies Prisma.CampaignOrderByWithRelationInput[];
  const ownedPropertyIds = new Set(residentProperties?.map(row => row.id));
  const advertisementFilter = visibleAdvertisements(now);
  if (residentProperties) advertisementFilter.ownerId = { in: residentProperties.map(row => row.ownerId) };
  const advertisementsFor = (where: Prisma.CampaignWhereInput) => db.campaign.findMany({
    where: { ...advertisementFilter, ...where }, include: { property: advertisementProperty }, take: 12, orderBy,
  });
  const [groups, advertisements] = await Promise.all([
    Promise.all(kinds.map(kind => db.campaign.findMany({ where: { ...selection, kind }, take: 12, orderBy }))),
    !propertyAds ? [] : residentProperties ? Promise.all([
      advertisementsFor({ propertyId: { in: [...ownedPropertyIds] } }),
      advertisementsFor({ propertyId: { notIn: [...ownedPropertyIds] } }),
    ]).then(rows => rows.flat()) : advertisementsFor({}),
  ]);
  const propertyBanners = advertisements.flatMap(row => {
    const ad = advertisementDto(row);
    return ad ? [{ ...ad, listing: null }] : [];
  }).slice(0, 6);
  const campaigns = groups.flat();
  if (!campaigns.length && !propertyBanners.length) return [];
  const targets: Prisma.RoomListingWhereInput = {
    OR: [
      { roomId: { in: [...new Set(campaigns.flatMap(row => row.roomId ? [row.roomId] : []))] } },
      { room: { propertyId: { in: [...new Set([
        ...campaigns.filter(row => !row.roomId).map(row => row.propertyId),
        ...propertyBanners.map(row => row.property.id),
      ])] } } },
    ],
  };
  const listings = await db.roomListing.findMany({
    where: { AND: [scope, targets] }, select: publicListingSelect,
    orderBy: [{ price: 'desc' }, { id: 'asc' }],
  });
  const listingBanners = groups.flatMap(group => {
    const ordered = residentProperties ? [...group].sort((a, b) =>
      Number(ownedPropertyIds.has(b.propertyId)) - Number(ownedPropertyIds.has(a.propertyId))) : group;
    return ordered.flatMap(row => {
    // The highest published price is a valid representative if any eligible
    // room can accept this discount. Public prices come from listing snapshots.
    const listing = listings.find(item => targetMatches(row, {
      roomId: item.roomId, propertyId: item.room.propertyId, ownerId: item.room.property.owner.id,
    }));
    const campaign = listing && publicOffer(row, listing.price, now);
    return listing && campaign ? [{ listing, campaign }] : [];
    }).slice(0, 6);
  });
  return [...listingBanners, ...propertyBanners.map(row => ({
    ...row,
    image: listings.find(item => item.room.propertyId === row.property.id && item.images.length)?.images[0] ?? null,
  }))];
}

async function lockedPromotion(db: Prisma.TransactionClient, campaignId: string, version: number) {
  check(campaignsEnabled(), 409, 'CAMPAIGNS_UNAVAILABLE', 'Ưu đãi đang tạm ngừng nhận lượt áp dụng mới.');
  await db.$queryRaw`SELECT id FROM "Campaign" WHERE id = ${campaignId}::uuid FOR UPDATE`;
  const campaign = await db.campaign.findUnique({
    where: { id: campaignId },
    include: { property: { select: { ownerId: true, owner: { select: { disabled: true, landlordProfile: { select: { status: true } } } } } } },
  });
  check(campaign?.kind === 'PROMOTION' && activeAt(campaign, new Date()) && campaign.approvedVersion === version &&
    campaign.ownerId === campaign.property.ownerId && !campaign.property.owner.disabled &&
    campaign.property.owner.landlordProfile?.status === 'APPROVED',
    409, 'PROMOTION_UNAVAILABLE', 'Ưu đãi đã thay đổi hoặc hết hiệu lực. Vui lòng kiểm tra lại.');
  return campaign;
}

export async function validatePublicPromotion(db: Prisma.TransactionClient, input: {
  campaignId: string; approvedVersion: number; listingId: string; roomId: string;
}) {
  const campaign = await lockedPromotion(db, input.campaignId, input.approvedVersion);
  const listing = await db.roomListing.findFirst({
    where: { ...publishedListingScope(), id: input.listingId, roomId: input.roomId },
    select: { version: true, price: true, room: { select: { propertyId: true, property: { select: { ownerId: true } } } } },
  });
  const discount = listing && rentDiscount(campaign, listing.price);
  check(listing && discount && targetMatches(campaign, {
    roomId: input.roomId, propertyId: listing.room.propertyId, ownerId: listing.room.property.ownerId,
  }), 409, 'PROMOTION_UNAVAILABLE', 'Ưu đãi không còn áp dụng cho tin đăng hoặc giá thuê này.');
  return { title: campaign.title, originalRent: listing.price, discountAmount: discount, listingVersion: listing.version,
    discountPeriods: campaign.discountPeriods ?? 1, conditions: campaign.conditions, ownerId: campaign.ownerId };
}

export async function verifyPromotionAtReservation(db: Prisma.TransactionClient, inquiry: {
  id: string; roomId: string; listingId: string | null; userId?: string | null;
}) {
  if (!campaignBillingEnabled()) return;
  const selection = await db.promotionApplication.findUnique({ where: { inquiryId: inquiry.id } });
  if (!selection) return;
  check(inquiry.listingId && !selection.contractId, 409, 'PROMOTION_UNAVAILABLE', 'Yêu cầu ưu đãi không còn hợp lệ.');
  const quote = await validatePublicPromotion(db, { ...selection, listingId: inquiry.listingId, roomId: inquiry.roomId });
  check(quote.originalRent.eq(selection.originalRent) && quote.discountAmount.eq(selection.discountAmount) &&
    quote.discountPeriods === (selection.discountPeriods ?? 1),
    409, 'PROMOTION_PRICE_CHANGED', 'Giá đã thay đổi. Người thuê cần chọn lại ưu đãi.');
  if (selection.conditionsSnapshot != null) {
    const renter = inquiry.userId ? await db.user.findUnique({ where: { id: inquiry.userId }, select: { tenantId: true } }) : null;
    check(renter?.tenantId && await isNewPromotionTenant(db, renter.tenantId, quote.ownerId),
      409, 'PROMOTION_TENANT_NOT_ELIGIBLE', 'Người thuê đã có quan hệ thuê với chủ trọ này.');
  }
  await db.promotionApplication.update({
    where: { id: selection.id }, data: { acceptedListingVersion: quote.listingVersion },
  });
}

export async function promotionToCommit(db: Prisma.TransactionClient, inquiryId: string, target: ListingTarget, monthlyRent: string, tenantId?: string) {
  if (!campaignBillingEnabled()) return null;
  const selection = await db.promotionApplication.findUnique({ where: { inquiryId } });
  if (!selection) return null;
  check(selection.acceptedListingVersion !== null && !selection.committedAt,
    409, 'PROMOTION_UNAVAILABLE', 'Ưu đãi chưa được xác minh hoặc đã được sử dụng.');
  if (selection.conditionsSnapshot != null) {
    check(tenantId && await isNewPromotionTenant(db, tenantId, target.ownerId, { roomId: target.roomId, since: selection.createdAt }),
      409, 'PROMOTION_TENANT_NOT_ELIGIBLE', 'Người thuê đã có quan hệ thuê với chủ trọ này.');
    check(selection.originalRent.eq(monthlyRent), 409, 'PROMOTION_PRICE_CHANGED',
      'Giá hợp đồng phải khớp với giá đã xác nhận trong yêu cầu ưu đãi.');
    return { id: selection.id };
  }
  const campaign = await lockedPromotion(db, selection.campaignId, selection.approvedVersion);
  const rent = new Prisma.Decimal(monthlyRent);
  const discount = rentDiscount(campaign, rent);
  check(targetMatches(campaign, target) && rent.eq(selection.originalRent) && discount?.eq(selection.discountAmount),
    409, 'PROMOTION_PRICE_CHANGED', 'Giá hợp đồng phải khớp với giá đã xác nhận trong yêu cầu ưu đãi.');
  return { id: selection.id, endsAt: campaign.endsAt };
}

export const promotionSummary = {
  title: true, originalRent: true, discountAmount: true, period: true, committedAt: true,
  discountPeriods: true, conditionsSnapshot: true,
} satisfies Prisma.PromotionApplicationSelect;
