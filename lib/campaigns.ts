export const campaignLabels = {
  DRAFT: 'Bản nháp', PENDING_REVIEW: 'Chờ kiểm duyệt', APPROVED: 'Đã duyệt', REJECTED: 'Bị từ chối',
  HIDDEN: 'Đã ẩn', PAUSED: 'Tạm dừng', EXPIRED: 'Hết hạn',
} as const;

export type CampaignStatus = keyof typeof campaignLabels;
export type CampaignKind = 'ADVERTISEMENT' | 'PROMOTION';
export const contactReferralCondition = 'Cho phép người đang thuê gửi thông tin giới thiệu người thuê mới.';
export type DiscountType = 'PERCENT' | 'FIXED';

export type Campaign = {
  id: string;
  propertyId: string;
  roomId: string | null;
  title: string;
  description: string;
  conditions: string;
  kind: CampaignKind;
  startsAt: string;
  endsAt: string;
  discountType: DiscountType | null;
  discountValue: string | null;
  discountPeriods?: number;
  effectiveStatus: CampaignStatus;
  decisionReason: string;
  version: number;
};

export type PublicCampaign = Pick<Campaign, 'id' | 'title' | 'description' | 'conditions' | 'kind' | 'endsAt'> & {
  approvedVersion: number;
  originalRent: string;
  discountAmount: string | null;
  firstMonthRent: string | null;
  discountPeriods?: number | null;
  estimatedSavings?: string | null;
};

export type PublicPropertyAdvertisement = {
  property: { id: string; name: string; address: string; publicPhone?: string | null };
  campaign: Omit<PublicCampaign, 'kind' | 'originalRent' | 'discountAmount' | 'firstMonthRent'> & {
    kind: 'ADVERTISEMENT';
    originalRent: null;
    discountAmount: null;
    firstMonthRent: null;
  };
};

export type PromotionSummary = {
  title: string;
  originalRent: string;
  discountAmount: string;
  period: string | null;
  committedAt: string | null;
  discountPeriods?: number;
  conditionsSnapshot?: string | null;
};

export const maxDiscountPeriods = 12;

export function includesPromotionPeriod(promotion: PromotionSummary | null | undefined, period: string): promotion is PromotionSummary {
  if (!promotion?.period || !/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) return false;
  const monthIndex = (value: string) => Number(value.slice(0, 4)) * 12 + Number(value.slice(5));
  const elapsed = monthIndex(period) - monthIndex(promotion.period);
  return elapsed >= 0 && elapsed < (promotion.discountPeriods ?? 1);
}

export function discountPeriodLabel(periods?: number | null) {
  return (periods ?? 1) === 1 ? 'kỳ đầu' : `${periods} kỳ đầu`;
}

export function promotionPreview(kind: DiscountType | null, value: string, rent: string, periods: number) {
  if (!kind || !/^\d+(?:\.\d{1,2})?$/.test(rent) || !/^\d+(?:\.\d{1,2})?$/.test(value)) return null;
  const cents = (amount: string) => {
    const [whole, decimal = ''] = amount.split('.');
    return BigInt(whole) * 100n + BigInt(decimal.padEnd(2, '0'));
  };
  const original = cents(rent), entered = cents(value);
  if (kind === 'PERCENT' && entered >= 10000n || kind === 'FIXED' && entered % 100n !== 0n) return null;
  const discount = kind === 'PERCENT' ? original * entered / 1000000n : entered / 100n;
  const reduced = original - discount * 100n;
  return discount > 0n && reduced >= 100n ? {
    rentAfter: Number(reduced) / 100,
    discount: Number(discount),
    savings: Number(discount * BigInt(periods)),
  } : null;
}

export type CampaignHistoryEntry = {
  id: string;
  action: string;
  details: { status: CampaignStatus; reason: string; version: number };
  createdAt: string;
  actor: { fullName: string };
};

const vietnamOffsetMs = 7 * 60 * 60_000;
export function campaignLocalTime(value: string) {
  return new Date(new Date(value).getTime() + vietnamOffsetMs).toISOString().slice(0, 16).replace('T', ' ');
}

export function campaignTimestamp(value: string) {
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(value)) return null;
  const parsed = new Date(value.replace(' ', 'T') + ':00+07:00');
  if (!Number.isFinite(parsed.getTime()) || campaignLocalTime(parsed.toISOString()) !== value) return null;
  return parsed.toISOString();
}
