import { actionAlert } from '@/lib/action-feedback';
import { router, useLocalSearchParams } from 'expo-router';
import {
  useRef, useState } from 'react';
import { Image, ScrollView,
} from 'react-native';
import { Text } from '@/components/Themed';
import { Card, PrimaryButton } from '@/components/ui';
import { useRental } from '@/context/RentalContext';
import { roomImageSource } from '@/lib/backend';

const labels = { pending: 'Chờ xử lý', in_progress: 'Đang sửa', completed: 'Hoàn thành', cancelled: 'Đã hủy' };

export default function Repairs() {
  const store = useRental();
  const { roomId } = useLocalSearchParams<{ roomId?: string }>();
  const host = store.currentUser?.role === 'host';
  const [busyId, setBusyId] = useState<string>();
  const saving = useRef(false);
  if (!store.currentUser) return <Text>Vui lòng đăng nhập.</Text>;
  const tenantId = store.currentUser.tenantId ?? store.currentTenantId;
  const items = store.repairRequests.filter(item => (host || (store.currentUser?.role === 'tenant' && !!tenantId && item.tenantId === tenantId))
    && (!roomId || item.roomId === roomId));

  const update = async (id: string, status: 'in_progress' | 'completed' | 'cancelled') => {
    if (saving.current) return;
    saving.current = true;
    setBusyId(id);
    try {
      await store.updateRepairStatus(id, status);
      actionAlert('Đã cập nhật', 'Trạng thái sửa chữa đã được lưu.');
    } catch (error) {
      actionAlert('Chưa cập nhật được', error instanceof Error ? error.message : 'Kiểm tra kết nối rồi thử lại.');
    } finally {
      saving.current = false;
      setBusyId(undefined);
    }
  };

  return (
    <ScrollView contentContainerStyle={{ padding: 20, gap: 14 }}>
      <Text style={{ fontSize: 24, fontWeight: 'bold' }}>Yêu cầu sửa chữa</Text>
      {store.currentUser.role === 'tenant' && <PrimaryButton title={roomId ? 'Tạo yêu cầu sửa chữa' : 'Mở phòng trọ của tôi'}
        onPress={() => roomId ? router.navigate({ pathname: '/my-room/[id]', params: { id: roomId, service: 'repair' } })
          : router.navigate('/(tabs)')} />}
      {!items.length && <Text accessibilityRole={store.dataError ? 'alert' : undefined}>{store.dataLoading ? 'Đang tải yêu cầu sửa chữa…'
        : store.dataError || 'Chưa có yêu cầu sửa chữa.'}</Text>}
      {!!store.dataError && <PrimaryButton title="Thử lại" tone="ghost" disabled={store.dataLoading}
        onPress={() => void store.refresh().catch(() => {})} />}
      {items.map((item) => (
        <Card key={item.id}>
          <Text>Phòng {store.roomById(item.roomId)?.code ?? 'chưa xác định'}</Text>
          <Text>{item.description}</Text>
          {item.images?.map((image, index) => <Image key={index} accessibilityLabel="Ảnh yêu cầu sửa chữa"
            source={roomImageSource(image)} style={{ width: '100%', height: 144, borderRadius: 8 }} resizeMode="contain" />)}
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
