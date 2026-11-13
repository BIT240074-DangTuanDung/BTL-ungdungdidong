import { Text } from '@/components/Themed';
import {
  Image,
  View,
} from 'react-native';
import { demoRoomPhotos } from '@/lib/room-photos';

export function RoomIllustration({ type }: { type?: string }) {
  return <View>
    <Image source={type === 'premium' ? demoRoomPhotos.premium : demoRoomPhotos.standardTwo}
      style={{ width: '100%', height: 190, borderRadius: 12 }} />
    <Text style={{ color: '#364453', marginVertical: 4 }}>Ảnh minh họa · {type === 'premium' ? 'Phòng cao cấp' : 'Phòng thường'}</Text>
  </View>;
}
