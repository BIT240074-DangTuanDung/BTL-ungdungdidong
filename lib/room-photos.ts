import type { ImageSourcePropType } from 'react-native';

import { roomImageSource } from '@/lib/backend';
import type { Room } from '@/lib/types';

export const demoRoomPhotos = {
  standardOne: require('../assets/images/rental-room-standard.jpg') as ImageSourcePropType,
  standardTwo: require('../assets/images/rental-room-standard-2.jpg') as ImageSourcePropType,
  premium: require('../assets/images/rental-room-balcony.jpg') as ImageSourcePropType,
};

export function getRoomPhoto(room?: Pick<Room, 'id' | 'type' | 'images'>) {
  if (!room) return undefined;

  const uploadedPhoto = room.images?.[0];
  if (uploadedPhoto) {
    return { source: roomImageSource(uploadedPhoto), isIllustration: false };
  }

  // Keep empty listings visually complete, but every sample is labeled as
  // an illustration until an owner uploads a real photo.
  const roomNumber = Number(room.id.match(/\d+$/)?.[0] ?? 0);
  const source = room.type === 'premium'
    ? demoRoomPhotos.premium
    : roomNumber % 2 === 0
      ? demoRoomPhotos.standardTwo
      : demoRoomPhotos.standardOne;

  return { source, isIllustration: true };
}
