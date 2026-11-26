import { actionAlert } from '@/lib/action-feedback';
import {
  useCallback, useRef, useState } from 'react';
import { router, useFocusEffect } from 'expo-router';
import { ScrollView,
} from 'react-native';
import { Text } from '@/components/Themed';
import { Card, PrimaryButton } from '@/components/ui';
import { hub } from '@/components/RoomHub';
import { useRental } from '@/context/RentalContext';
import { formatDate, formatVnd } from '@/lib/format';
import type { InquiryStatus } from '@/lib/types';
import { backendUrl } from '@/lib/backend';

const labels: Record<InquiryStatus, string> = {
  new: 'Chờ xử lý', contacted: 'Đã liên hệ', accepted: 'Đã chấp nhận', rejected: 'Đã từ chối', cancelled: 'Đã hủy',
};

export default function Requests() {
  const store = useRental();
  const host = store.userRole === 'host';
  const { refresh } = store;
  const [busyId, setBusyId] = useState<string>();
  const saving = useRef(false);
  const [loadError, setLoadError] = useState('');
  const [loading, setLoading] = useState(!!backendUrl);
  const requests = store.inquiries.filter((item) => host || (item.userId === store.currentUser?.id && !!store.currentUser));
  const reload = useCallback(async () => {
    if (!backendUrl) return;
    setLoading(true);
    setLoadError('');
    try { await refresh(); }
    catch (error) { setLoadError(error instanceof Error ? error.message : 'Chưa tải được yêu cầu thuê.'); }
    finally { setLoading(false); }
  }, [refresh]);
  useFocusEffect(useCallback(() => { void reload(); }, [reload]));

  const update = async (id: string, status: 'contacted' | 'accepted' | 'rejected' | 'cancelled') => {
    if (saving.current) return;
    saving.current = true;
    setBusyId(id);
    try {
      if (status === 'contacted') await store.markInquiryContacted(id);
      else await store.resolveInquiry(id, status);
      actionAlert('Đã cập nhật', 'Trạng thái yêu cầu đã được lưu.');
    } catch (error) {
      actionAlert('Chưa cập nhật được', error instanceof Error ? error.message : 'Kiểm tra kết nối rồi thử lại.');
    } finally {
      saving.current = false;
      setBusyId(undefined);
    }
  };

  return (
    <ScrollView contentContainerStyle={hub.page}>
      <Text style={hub.title}>{host ? 'Quản lý yêu cầu thuê' : 'Yêu cầu của tôi'}</Text>
      <Text style={hub.subtitle}>Sau khi chấp nhận, chủ trọ xác nhận ngày bắt đầu, giá thuê và người thanh toán.</Text>
      {!store.currentUser && <PrimaryButton title="Đăng nhập" onPress={() => router.push('/auth/login')} />}
      {backendUrl && <PrimaryButton title={loading ? 'Đang tải…' : loadError ? 'Thử lại' : 'Tải lại'} tone="ghost" disabled={loading} onPress={() => void reload()} />}
      {loadError ? <Text accessibilityRole="alert">{loadError}</Text> : null}
      {!loading && !loadError && !requests.length && <Card><Text>Chưa có yêu cầu thuê.</Text>{!host && <PrimaryButton title="Tìm phòng phù hợp" tone="ghost" onPress={() => router.push('/')} />}</Card>}
      {requests.map((item) => {
        const tenantId = item.user?.tenantId;
        const room = store.roomById(item.roomId);
        return (
        <Card key={item.id}>
          <Text style={hub.section}>{item.listing?.title ?? ('Phòng ' + (item.room?.code ?? store.roomById(item.roomId)?.code ?? 'đã ngừng đăng'))}</Text>
          <Text style={hub.price}>{labels[item.status]}</Text>
          <Text>{item.name} · {item.phone}</Text>
          <Text style={hub.subtitle}>{item.message}</Text>
          {item.promotion && <Text>
            {item.promotion.title} · Giảm {formatVnd(Number(item.promotion.discountAmount))} mỗi kỳ trong {item.promotion.discountPeriods ?? 1} kỳ đầu
            {item.promotion.committedAt ? ' · Đã chốt' : ' · Kiểm tra lại khi xác nhận thuê'}
          </Text>}
          <Text style={hub.subtitle}>{formatDate(item.createdAt)}</Text>
          {host && item.status === 'accepted' && (
            !tenantId ? <Text>Khách chưa liên kết tài khoản người thuê với yêu cầu này.</Text>
            : !room || (room.status !== 'reserved' && room.status !== 'occupied') ? <Text>Phòng không còn được giữ chỗ. Hãy kiểm tra trạng thái phòng.</Text>
            : <PrimaryButton title="Hồ sơ thuê phòng" onPress={() => router.push({ pathname: '/rental/[id]', params: { id: room.id, inquiryId: item.id } })} />
          )}
          {['new', 'contacted'].includes(item.status) && (host ? <>
            {item.status === 'new' && <PrimaryButton title="Đánh dấu đã liên hệ" tone="ghost" disabled={!!busyId} onPress={() => void update(item.id, 'contacted')} />}
            <PrimaryButton title={busyId === item.id ? 'Đang lưu…' : 'Chấp nhận & giữ phòng'} disabled={!!busyId || store.roomById(item.roomId)?.status !== 'vacant'} onPress={() => void update(item.id, 'accepted')} />
            <PrimaryButton title="Từ chối" tone="ghost" disabled={!!busyId} onPress={() => void update(item.id, 'rejected')} />
          </> : <PrimaryButton title="Hủy yêu cầu" tone="ghost" disabled={!!busyId} onPress={() => void update(item.id, 'cancelled')} />)}
          {!host && item.status === 'accepted' && room?.status !== 'occupied' && <PrimaryButton title={busyId === item.id ? 'Đang hủy…' : 'Hủy giữ chỗ'} tone="ghost" disabled={!!busyId} onPress={() => void update(item.id, 'cancelled')} />}
        </Card>
      );
      })}
    </ScrollView>
  );
}
