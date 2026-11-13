import {
  useState } from 'react';
import { Alert,
  ScrollView,
} from 'react-native';
import { Text } from '@/components/Themed';
import { Card, PrimaryButton } from '@/components/ui';
import { useRental } from '@/context/RentalContext';

const labels = { pending: 'Chờ xử lý', in_progress: 'Đang sửa', completed: 'Hoàn thành', cancelled: 'Đã hủy' };

export default function Repairs() {
  const store = useRental();
  const host = store.currentUser?.role === 'host';
  const [busyId, setBusyId] = useState<string>();
  if (!store.currentUser) return <Text>Vui lòng đăng nhập.</Text>;
  const items = store.repairRequests.filter((item) => host || item.tenantId === store.currentTenantId);

  const update = async (id: string, status: 'in_progress' | 'completed' | 'cancelled') => {
    if (busyId) return;
    setBusyId(id);
    try {
      await store.updateRepairStatus(id, status);
      Alert.alert('Đã cập nhật', 'Trạng thái sửa chữa đã được lưu.');
    } catch (error) {
      Alert.alert('Chưa cập nhật được', error instanceof Error ? error.message : 'Kiểm tra kết nối rồi thử lại.');
    } finally {
      setBusyId(undefined);
    }
  };

  return (
    <ScrollView contentContainerStyle={{ padding: 20, gap: 14 }}>
      <Text style={{ fontSize: 24, fontWeight: 'bold' }}>Yêu cầu sửa chữa</Text>
      <Text>Người thuê gửi yêu cầu từ màn hình chi tiết phòng đang thuê.</Text>
      {!items.length && <Text>Chưa có yêu cầu sửa chữa.</Text>}
      {items.map((item) => (
        <Card key={item.id}>
          <Text>Phòng {store.roomById(item.roomId)?.code}</Text>
          <Text>{item.description}</Text>
          <Text>{labels[item.status]}</Text>
          <Text>{new Date(item.createdAt).toLocaleString('vi-VN')}</Text>
          {host && item.status === 'pending' && <PrimaryButton title={busyId === item.id ? 'Đang lưu…' : 'Tiếp nhận sửa chữa'} disabled={!!busyId} onPress={() => void update(item.id, 'in_progress')} />}
          {host && item.status === 'in_progress' && <PrimaryButton title={busyId === item.id ? 'Đang lưu…' : 'Hoàn thành sửa chữa'} disabled={!!busyId} onPress={() => void update(item.id, 'completed')} />}
          {!host && item.status === 'pending' && <PrimaryButton title={busyId === item.id ? 'Đang hủy…' : 'Hủy yêu cầu'} tone="ghost" disabled={!!busyId} onPress={() => void update(item.id, 'cancelled')} />}
        </Card>
      ))}
    </ScrollView>
  );
}
