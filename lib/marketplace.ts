export const marketplaceEnabled = !!process.env.EXPO_PUBLIC_API_URL && process.env.EXPO_PUBLIC_MARKETPLACE_ENABLED === 'true';
export type Listing = {
  id: string; roomId: string; title: string; description: string; price: string;
  address: string; area: string; images: string[]; amenities: string[];
  status?: string; version?: number; decisionNote?: string;
  room?: { type?: string; propertyId: string; maxOccupants: number; property: { owner: { id: string; landlordProfile: { displayName: string; bio: string; publicPhone: string | null } } } };
};
export const listingLabels: Record<string,string> = { DRAFT: 'Bản nháp', PENDING_REVIEW: 'Chờ duyệt', PUBLISHED: 'Đang đăng', REJECTED: 'Bị từ chối', HIDDEN: 'Đã ẩn', EXPIRED: 'Hết hạn' };
