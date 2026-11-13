import {
  useState } from 'react';
import { router } from 'expo-router';
import { Alert,
  ScrollView,
} from 'react-native';
import { Text } from '@/components/Themed';
import { Card, PrimaryButton } from '@/components/ui';
import { hub } from '@/components/RoomHub';
import { useRental } from '@/context/RentalContext';
import { formatDate } from '@/lib/format';
import type { InquiryStatus } from '@/lib/types';

const labels: Record<InquiryStatus, string> = {
  new: 'Chờ xử lý', contacted: 'Đã liên hệ', accepted: 'Đã chấp nhận', rejected: 'Đã từ chối', cancelled: 'Đã hủy',
};

export default function Requests() {
  const store = useRental();
  const host = store.userRole === 'host';
  const [busyId, setBusyId] = useState<string>();
  const requests = store.inquiries.filter((item) => host || (item.userId === store.currentUser?.id && !!store.currentUser));

  const update = async (id: string, status: 'contacted' | 'accepted' | 'rejected' | 'cancelled') => {
    if (busyId) return;
    setBusyId(id);
    try {
      if (status === 'contacted') await store.markInquiryContacted(id);
      else await store.resolveInquiry(id, status);
      Alert.alert('Đã cập nhật', 'Trạng thái yêu cầu đã được lưu.');
    } catch (error) {
      Alert.alert('Chưa cập nhật được', error instanceof Error ? error.message : 'Kiểm tra kết nối rồi thử lại.');
    } finally {
      setBusyId(undefined);
    }
  };

  return (
    <ScrollView contentContainerStyle={hub.page}>
      <Text style={hub.title}>{host ? 'Quản lý yêu cầu thuê' : 'Yêu cầu của tôi'}</Text>
      <Text style={hub.subtitle}>Yêu cầu được chủ trọ xét duyệt trước khi hai bên lập hợp đồng.</Text>
      {!store.currentUser && <PrimaryButton title="Đăng nhập" onPress={() => router.push('/auth/login')} />}
      {!requests.length && <Card><Text>Chưa có yêu cầu thuê.</Text><PrimaryButton title="Tìm phòng phù hợp" tone="ghost" onPress={() => router.push('/')} /></Card>}
      {requests.map((item) => (
        <Card key={item.id}>
          <Text style={hub.section}>{item.listing?.title ?? ('Phòng ' + (item.room?.code ?? store.roomById(item.roomId)?.code ?? 'đã ngừng đăng'))}</Text>
          <Text style={hub.price}>{labels[item.status]}</Text>
          <Text>{item.name} · {item.phone}</Text>
          <Text style={hub.subtitle}>{item.message}</Text>
          <Text style={hub.subtitle}>{formatDate(item.createdAt)}</Text>
          {['new', 'contacted'].includes(item.status) && (host ? <>
            {item.status === 'new' && <PrimaryButton title="Đánh dấu đã liên hệ" tone="ghost" disabled={!!busyId} onPress={() => void update(item.id, 'contacted')} />}
            <PrimaryButton title={busyId === item.id ? 'Đang lưu…' : 'Chấp nhận & giữ phòng'} disabled={!!busyId || store.roomById(item.roomId)?.status !== 'vacant'} onPress={() => void update(item.id, 'accepted')} />
            <PrimaryButton title="Từ chối" tone="ghost" disabled={!!busyId} onPress={() => void update(item.id, 'rejected')} />
          </> : <PrimaryButton title="Hủy yêu cầu" tone="ghost" disabled={!!busyId} onPress={() => void update(item.id, 'cancelled')} />)}
          {!host && item.status === 'accepted' && <PrimaryButton title={busyId === item.id ? 'Đang hủy…' : 'Hủy giữ chỗ'} tone="ghost" disabled={!!busyId} onPress={() => void update(item.id, 'cancelled')} />}
        </Card>
      ))}
    </ScrollView>
  );
}
