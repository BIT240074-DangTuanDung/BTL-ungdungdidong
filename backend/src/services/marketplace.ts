import { Prisma } from '@prisma/client';
import type { Db } from './access';
import type { Actor } from '../middlewares/auth';
import { check } from '../utils/errors';

export const marketplaceEnabled = () =>
  process.env.NODE_ENV === 'production' || process.env.MARKETPLACE_ENABLED === 'true';

export function publishedListingScope(
  now = new Date(),
): Prisma.RoomListingWhereInput {
  return {
    status: 'PUBLISHED',
    OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
    room: {
      status: 'vacant',
      property: {
        owner: { disabled: false, landlordProfile: { status: 'APPROVED' } },
      },
    },
  };
}

export function publicRoomScope(): Prisma.RoomWhereInput {
  return marketplaceEnabled()
    ? { status: 'vacant', listings: { some: publishedListingScope() } }
    : { listed: true, status: 'vacant' };
}

export async function listingSource(
  db: Db,
  roomId: string,
  requestedId?: string,
) {
  if (!marketplaceEnabled() && !requestedId) return undefined;
  const listing = await db.roomListing.findFirst({
    where: { ...publishedListingScope(), roomId, id: requestedId },
    select: { id: true },
  });
  check(
    listing,
    409,
    'LISTING_UNAVAILABLE',
    'Tin đã thay đổi hoặc ngừng nhận yêu cầu.',
  );
  return listing.id;
}

export async function requireApprovedLandlord(db: Db, actor: Actor) {
  check(
    actor.role === 'host',
    403,
    'FORBIDDEN',
    'Chỉ chủ trọ được thực hiện thao tác này.',
  );
  await db.$queryRaw(
    Prisma.sql`SELECT "userId" FROM "LandlordProfile" WHERE "userId" = ${actor.id}::uuid FOR UPDATE`,
  );
  const profile = await db.landlordProfile.findUnique({
    where: { userId: actor.id },
  });
  check(
    profile?.status === 'APPROVED',
    403,
    'LANDLORD_NOT_APPROVED',
    'Hồ sơ chủ trọ chưa được phê duyệt hoặc đã bị đình chỉ.',
  );
  return profile;
}

export async function invalidateRoomListings(db: Db, roomId: string) {
  if (!marketplaceEnabled()) return;
  await db.roomListing.updateMany({
    where: { roomId, status: { in: ['PUBLISHED', 'PENDING_REVIEW'] } },
    data: {
      status: 'DRAFT',
      publishedAt: null,
      submittedAt: null,
      version: { increment: 1 },
      decisionNote:
        'Thông tin phòng thay đổi. Vui lòng cập nhật tin và gửi duyệt lại.',
    },
  });
}

export const publicListingSelect = {
  id: true,
  roomId: true,
  title: true,
  description: true,
  price: true,
  address: true,
  area: true,
  images: true,
  amenities: true,
  publishedAt: true,
  room: {
    select: {
      propertyId: true,
      type: true,
      maxOccupants: true,
      property: {
        select: {
          owner: {
            select: {
              id: true,
              landlordProfile: {
                select: { displayName: true, bio: true, publicPhone: true },
              },
            },
          },
        },
      },
    },
  },
} as const;

// Compatibility DTO for existing room screens; publication fields always come
// from the reviewed snapshot, never from independently edited management data.
export async function publicRoomDtos<T extends { id: string }>(
  db: Db,
  rooms: T[],
) {
  if (!marketplaceEnabled() || rooms.length === 0) return rooms;
  const listings = await db.roomListing.findMany({
    where: {
      AND: [
        publishedListingScope(),
        { roomId: { in: rooms.map((room) => room.id) } },
      ],
    },
  });
  const byRoom = new Map(listings.map((listing) => [listing.roomId, listing]));
  return rooms.flatMap((room) => {
    const listing = byRoom.get(room.id);
    if (!listing) return [];
    return [
      {
        ...room,
        listingId: listing.id,
        listed: true,
        price: listing.price,
        area: listing.area,
        description: listing.description,
        images: listing.images,
        amenities: listing.amenities,
        moderationNote: undefined,
      },
    ];
  });
}
