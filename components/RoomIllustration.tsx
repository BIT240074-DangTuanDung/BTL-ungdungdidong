import { Text } from '@/components/Themed';
import { View } from 'react-native';

export function RoomIllustration() {
  return <View style={{ minHeight: 88, borderRadius: 12, padding: 16, justifyContent: 'center', alignItems: 'center', backgroundColor: '#EAF3FF' }}>
    <Text style={{ color: '#364453' }}>Chủ trọ chưa đăng ảnh phòng.</Text>
  </View>;
}
