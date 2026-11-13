import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';

type Details = { id: string; images: string[]; amenities: string[] };

export async function syncRoomDetails(
  tx: Prisma.TransactionClient,
  room: Details,
) {
  const images = [...new Set(room.images)];
  const assets = await tx.mediaAsset.findMany({
    where: { roomId: room.id, deletedAt: null },
    select: { id: true, storageKey: true },
  });
  const assetIds = new Map(
    assets.map((asset) => ['/api/media/' + asset.storageKey, asset.id]),
  );
  const previous = await tx.roomImage.findMany({
    where: { roomId: room.id },
    orderBy: { position: 'asc' },
  });
  if (
    previous.length !== images.length ||
    previous.some(
      (image, index) =>
        image.url !== images[index] ||
        image.assetId !== (assetIds.get(image.url) ?? null),
    )
  ) {
    await tx.roomImage.deleteMany({ where: { roomId: room.id } });
    await tx.roomImage.createMany({
      data: images.map((url, position) => ({
        roomId: room.id,
        url,
        position,
        assetId: assetIds.get(url),
      })),
    });
  }
  const amenityIds = new Set<string>();
  for (const raw of new Set(room.amenities)) {
    const name = raw.trim().normalize('NFC');
    if (!name || name.length > 100) continue;
    const code =
      'amen_' +
      createHash('sha256')
        .update(name.toLocaleLowerCase('vi'))
        .digest('hex')
        .slice(0, 32);
    const known = await tx.amenity.findFirst({
      where: { name: { equals: name, mode: 'insensitive' } },
      orderBy: { code: 'asc' },
    });
    const amenity =
      known ??
      (await tx.amenity.upsert({
        where: { code },
        create: { code, name },
        update: {},
      }));
    amenityIds.add(amenity.id);
  }
  await tx.roomAmenity.deleteMany({
    where: { roomId: room.id, amenityId: { notIn: [...amenityIds] } },
  });
  if (amenityIds.size)
    await tx.roomAmenity.createMany({
      data: [...amenityIds].map((amenityId) => ({
        roomId: room.id,
        amenityId,
      })),
      skipDuplicates: true,
    });
}
