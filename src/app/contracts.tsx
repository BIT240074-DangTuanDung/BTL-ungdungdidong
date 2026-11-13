import {
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { Text } from '@/components/Themed';
import { Card, PrimaryButton } from '@/components/ui';
import { useRental } from '@/context/RentalContext';
import { formatVnd } from '@/lib/format';

export default function ContractsScreen() {
  const { contracts, rooms, tenants, userRole, refresh } = useRental();
  return <ScrollView contentContainerStyle={styles.page}>
    <Text style={styles.title}>Hợp đồng thuê</Text>
    <PrimaryButton title="Tải lại" tone="ghost" onPress={() => void refresh()}/>
    {contracts.length === 0 ? <Card><Text>Chưa có hợp đồng thuê được liên kết với tài khoản này.</Text></Card> : contracts.map(contract => {
      const room = rooms.find(row => row.id === contract.roomId);
      const tenant = tenants.find(row => row.id === contract.tenantId);
      return <Card key={contract.id}>
        <View style={{ gap: 6 }}>
          <Text style={styles.name}>Phòng {room?.code ?? '—'}</Text>
          {userRole === 'host' && tenant ? <Text>Người thuê: {tenant.fullName} · {tenant.phone}</Text> : null}
          <Text>Tiền thuê: {formatVnd(contract.monthlyRent)}/tháng</Text>
          <Text>Bắt đầu: {new Date(contract.startDate).toLocaleDateString('vi-VN')}</Text>
          {contract.endDate ? <Text>Kết thúc: {new Date(contract.endDate).toLocaleDateString('vi-VN')}</Text> : null}
          <Text style={{ fontWeight: '700', color: contract.active ? '#16804A' : '#687385' }}>{contract.active ? 'Đang hiệu lực' : 'Đã kết thúc'}</Text>
        </View>
      </Card>;
    })}
  </ScrollView>;
}
const styles = StyleSheet.create({ page: { padding: 18, gap: 12, width: '100%', maxWidth: 700, alignSelf: 'center' }, title: { fontSize: 24, fontWeight: '800' }, name: { fontSize: 18, fontWeight: '700' } });
