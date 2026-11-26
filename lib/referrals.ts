import { formatVnd } from './format';

export const programStatusLabels: Record<string, string> = {
  DRAFT: 'Bản nháp', PENDING_REVIEW: 'Chờ kiểm duyệt', APPROVED: 'Đã duyệt',
  REJECTED: 'Đã từ chối', HIDDEN: 'Đã ẩn', PAUSED: 'Tạm dừng',
};
export const referralStatusLabels: Record<string, string> = {
  AWAITING_CONTRACT: 'Chờ hợp đồng', AWAITING_PAYMENT: 'Chờ thu đủ kỳ đầu',
  ELIGIBLE: 'Đủ điều kiện', CANCELLED: 'Đã hủy', PAID: 'Đã chi',
};
export type PublicReferralProgram = {
  id: string; title: string; conditions: string; rateType: 'FIXED' | 'PERCENT'; rateValue: string; endsAt: string;
};
export type ReferralProgram = PublicReferralProgram & {
  propertyId: string; roomId: string | null; startsAt: string; status: string; reason: string; version: number;
};
export type ReferralCode = {
  id: string; programId: string; code: string; revokedAt: string | null; usable: boolean;
  program: { title: string; endsAt: string; status: string };
};
export type Referral = {
  id: string; title: string; status: string; reviewRequired: boolean; amount: string | null;
  payout: { paidOn: string; amount: string; method?: string; reference?: string } | null;
  rateType?: PublicReferralProgram['rateType']; rateValue?: string; rentBasis?: string | null;
  referred?: { fullName: string }; inquiry?: { room: { code: string; property: { name: string } } };
};
export type ReferralEvent = {
  id: string; action: string; details: { reason?: string }; createdAt: string; actor: { fullName: string };
};
export const referralActionLabels: Record<string, string> = {
  created: 'Đã tạo', edited: 'Đã sửa', submit: 'Đã gửi duyệt', approved: 'Đã duyệt',
  rejected: 'Đã từ chối', hidden: 'Đã ẩn', pause: 'Đã tạm dừng', resume: 'Đã tiếp tục',
};
export function formatReferralRate(rateType: PublicReferralProgram['rateType'], rateValue: string) {
  return rateType === 'PERCENT' ? Number(rateValue).toLocaleString('vi-VN') + '%' : formatVnd(Number(rateValue));
}
export const referralPageSize = 20;

export function referralPage(path: string, page: number) {
  return path + '?page=' + page + '&limit=' + referralPageSize;
}
