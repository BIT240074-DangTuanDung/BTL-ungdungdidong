import {
  useMemo,
  useState } from 'react';
import { Alert,
  ScrollView,
  StyleSheet,
  View,
  } from 'react-native';
import { router,
  useLocalSearchParams } from 'expo-router';
import { Text,
  TextInput,
} from '@/components/Themed';
import { Card, FieldLabel, PrimaryButton } from '@/components/ui';
import { useRental } from '@/context/RentalContext';
import { formatVnd } from '@/lib/format';

const today = () => new Date().toISOString().slice(0, 10);
export default function NewContractScreen() {
  const params = useLocalSearchParams<{ roomId?: string; tenantId?: string }>();
  const store = useRental();
  const room = store.rooms.find(item => item.id === params.roomId);
  const tenant = store.tenants.find(item => item.id === params.tenantId);
  const property = store.properties.find(item => item.id === room?.propertyId);
  const [startDate, setStartDate] = useState(today());
  const [endDate, setEndDate] = useState('');
  const [rent, setRent] = useState(room ? String(room.price) : '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const canSubmit = useMemo(() => !!room && !!tenant && /^\d{4}-\d{2}-\d{2}$/.test(startDate)
    && (!endDate || (/^\d{4}-\d{2}-\d{2}$/.test(endDate) && endDate > startDate))
    && Number.isFinite(Number(rent)) && Number(rent) > 0, [room, tenant, startDate, endDate, rent]);

  async function submit() {
    if (!canSubmit || !room || !tenant) { setError('Kiểm tra ngày bắt đầu, ngày kết thúc và tiền thuê.'); return; }
    setBusy(true); setError('');
    try {
      await store.createContract({ roomId: room.id, tenantId: tenant.id, startDate,
        ...(endDate ? { endDate } : {}), monthlyRent: Number(rent), deposit: 0 });
      await store.refresh();
      Alert.alert('Đã lập hợp đồng', `Hợp đồng phòng ${room.code} đã được tạo và phòng được liên kết với người thuê.`);
      router.back();
    } catch (e) { setError(e instanceof Error ? e.message : 'Chưa tạo được hợp đồng. Vui lòng thử lại.'); }
    finally { setBusy(false); }
  }

  return <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
    <Text style={styles.title}>Lập hợp đồng thuê</Text>
    {!room || !tenant ? <Card><Text>Không tìm thấy phòng hoặc người thuê. Hãy mở chức năng này từ yêu cầu đã xác nhận trong danh sách mã mời.</Text></Card> : <>
      <Card><Text style={styles.name}>Phòng {room.code} · {property?.name ?? 'Nhà trọ'}</Text><Text>Người thuê: {tenant.fullName}</Text><Text>Giá phòng hiện tại: {formatVnd(room.price)}/tháng</Text></Card>
      <FieldLabel>Ngày bắt đầu (YYYY-MM-DD)</FieldLabel><TextInput value={startDate} onChangeText={setStartDate} placeholder="2026-11-11" style={styles.input}/>
      <FieldLabel>Ngày kết thúc (không bắt buộc)</FieldLabel><TextInput value={endDate} onChangeText={setEndDate} placeholder="YYYY-MM-DD" style={styles.input}/>
      <FieldLabel>Tiền thuê mỗi tháng (đồng)</FieldLabel><TextInput value={rent} onChangeText={setRent} keyboardType="numeric" placeholder="5000000" style={styles.input}/>
      <View style={{ gap: 10 }}><PrimaryButton title={busy ? 'Đang lưu…' : 'Tạo hợp đồng'} disabled={busy || !canSubmit} onPress={() => void submit()}/><PrimaryButton title="Quay lại" tone="ghost" disabled={busy} onPress={() => router.back()}/></View>
      {error ? <Text accessibilityRole="alert" style={{ color: '#B42318' }}>{error}</Text> : null}
    </>}
  </ScrollView>;
}
const styles = StyleSheet.create({ page: { padding: 20, gap: 12, width: '100%', maxWidth: 600, alignSelf: 'center' }, title: { fontSize: 24, fontWeight: '800', marginBottom: 8 }, name: { fontSize: 18, fontWeight: '700' }, input: { borderWidth: 1, borderColor: '#D5E0ED', borderRadius: 12, backgroundColor: '#fff', color: '#17243B', padding: 13, marginBottom: 6 } });
