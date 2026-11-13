import {
  useState } from 'react';
import { Alert,
  ScrollView,
  StyleSheet,
  } from 'react-native';
import { router,
  useLocalSearchParams } from 'expo-router';
import { Text,
  useThemeColor,
  TextInput,
} from '@/components/Themed';
import { Card, FieldLabel, PrimaryButton } from '@/components/ui';
import { hub } from '@/components/RoomHub';
import { useRental } from '@/context/RentalContext';
import { request } from '@/lib/backend';

export default function InquiryRequestScreen() {
  const { roomId, listingId, title } = useLocalSearchParams<{ roomId: string; listingId?: string; title?: string }>();
  const user = useRental().currentUser;
  const card = useThemeColor({}, 'card');
  const border = useThemeColor({}, 'border');
  const muted = useThemeColor({}, 'muted');
  const [name, setName] = useState(user?.fullName ?? '');
  const [phone, setPhone] = useState(user?.phone ?? '');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  if (user && !['tenant', 'viewer'].includes(user.role)) {
    return <Text style={hub.page}>Chỉ người thuê hoặc người xem mới có thể gửi yêu cầu thuê phòng.</Text>;
  }

  async function submit() {
    if (busy) return;
    if (!roomId || name.trim().length < 2 || phone.trim().length < 7) {
      Alert.alert('Thiếu thông tin', 'Vui lòng nhập họ tên và số điện thoại hợp lệ.');
      return;
    }
    setBusy(true);
    try {
      await request(user ? '/inquiries' : '/v1/public/inquiries', 'POST', {
        roomId,
        ...(listingId ? { listingId } : {}),
        name: name.trim(),
        phone: phone.trim(),
        message: message.trim() || 'Tôi muốn thuê phòng và mong chủ trọ liên hệ để sắp xếp lịch xem phòng.',
      });
      Alert.alert('Đã gửi yêu cầu', 'Chủ trọ đã nhận được tên và số điện thoại của bạn để liên hệ, sắp xếp lịch xem trọ.', [
        { text: 'Đóng', onPress: () => router.back() },
      ]);
    } catch (error) {
      Alert.alert('Chưa gửi được', error instanceof Error ? error.message : 'Kiểm tra kết nối rồi thử lại.');
    } finally {
      setBusy(false);
    }
  }

  return <ScrollView contentContainerStyle={hub.page} keyboardShouldPersistTaps="handled">
    <Text style={hub.title}>Gửi yêu cầu thuê</Text>
    <Text style={hub.subtitle}>{title ? `Phòng đăng tin: ${title}` : 'Điền thông tin để chủ trọ liên hệ và hẹn lịch xem phòng.'}</Text>
    <Card>
      <FieldLabel>Họ và tên</FieldLabel>
      <TextInput accessibilityLabel="Họ và tên liên hệ" value={name} onChangeText={setName} autoCapitalize="words" placeholder="Nguyễn Văn A" placeholderTextColor={muted} style={[styles.input, { backgroundColor: card, borderColor: border }]} />
      <FieldLabel>Số điện thoại</FieldLabel>
      <TextInput accessibilityLabel="Số điện thoại liên hệ" value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="0912345678" placeholderTextColor={muted} style={[styles.input, { backgroundColor: card, borderColor: border }]} />
      <FieldLabel>Lời nhắn (không bắt buộc)</FieldLabel>
      <TextInput accessibilityLabel="Lời nhắn chủ trọ" value={message} onChangeText={setMessage} multiline maxLength={1000} placeholder="Thời gian phù hợp để liên hệ…" placeholderTextColor={muted} style={[styles.input, styles.message, { backgroundColor: card, borderColor: border }]} />
      <Text style={{ color: muted, marginBottom: 12 }}>Chủ trọ sẽ nhận thông báo để chủ động liên hệ và sắp xếp lịch xem trọ.</Text>
      <PrimaryButton title={busy ? 'Đang gửi…' : 'Gửi yêu cầu cho chủ trọ'} disabled={busy} onPress={() => void submit()} />
    </Card>
  </ScrollView>;
}

const styles = StyleSheet.create({
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 12, fontSize: 16, color: '#17243B', marginBottom: 16 },
  message: { minHeight: 90, textAlignVertical: 'top' },
});
