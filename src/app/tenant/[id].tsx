import {
  router,
  useLocalSearchParams } from 'expo-router';
import { Alert,
  Linking,
  ScrollView,
  StyleSheet,
  } from 'react-native';
import { useState } from 'react';

import { Text,
  View,
  useThemeColor,
  TextInput,
} from '@/components/Themed';
import { Card, PrimaryButton } from '@/components/ui';
import { useRental } from '@/context/RentalContext';
import { formatDate, formatVnd } from '@/lib/format';

export default function TenantDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const store = useRental();
  const tenant = store.tenantById(id);
  const muted = useThemeColor({}, 'muted');
  const [note, setNote] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  if (!tenant) {
    return (
      <View style={styles.container}>
        <Text>Không tìm thấy khách thuê.</Text>
      </View>
    );
  }

  const contracts = store.contracts.filter((item) => item.tenantId === tenant.id);
  const active = contracts.find((item) => item.active);
  const room = active ? store.roomById(active.roomId) : undefined;

  if (store.userRole !== 'host') return <Text style={{padding:24}}>Chỉ chủ trọ được truy cập mục này.</Text>;

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={styles.name}>{tenant.fullName}</Text>
      <Card>
        <Text>Điện thoại: {tenant.phone}</Text>
        <Text>CCCD: {tenant.idNumber || '—'}</Text>
        <Text>Ghi chú riêng của bạn</Text>
        <TextInput value={note ?? tenant.note} onChangeText={setNote} multiline maxLength={2000} accessibilityLabel="Ghi chú riêng về khách thuê" style={{ borderWidth: 1, borderColor: '#BCCDE0', color: muted, borderRadius: 8, padding: 12 }} />
        <PrimaryButton title={saving ? 'Đang lưu…' : 'Lưu ghi chú'} disabled={saving || note === null} onPress={async () => {
          setSaving(true);
          try { await store.updateTenant(tenant.id, { note: note ?? '' }); setNote(null); }
          catch (error) { Alert.alert('Chưa lưu được', error instanceof Error ? error.message : 'Vui lòng thử lại.'); }
          finally { setSaving(false); }
        }} />
        <PrimaryButton title="Gọi điện" onPress={() => Linking.openURL(`tel:${tenant.phone}`)} />
      </Card>
      {active && room ? (
        <Card>
          <Text style={styles.section}>Hợp đồng hiện tại</Text>
          <Text>
            Phòng {room.code} · {formatVnd(active.monthlyRent)}/tháng
          </Text>
          <Text style={{ color: muted }}>Bắt đầu {formatDate(active.startDate)}</Text>
          <PrimaryButton
            title="Mở phòng"
            tone="ghost"
            onPress={() => router.push({ pathname: '/room/[id]', params: { id: room.id } })}
          />
        </Card>
      ) : (
        <Text style={{ color: muted }}>Khách chưa được gắn phòng.</Text>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    padding: 16,
    gap: 12,
  },
  name: {
    fontSize: 26,
    fontWeight: '800',
  },
  section: {
    fontSize: 16,
    fontWeight: '800',
  },
});
