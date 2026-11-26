import { actionAlert } from '@/lib/action-feedback';
import {
  useCallback,
  useEffect,
  useState } from 'react';
import { FlatList,
  Pressable,
  View,
} from 'react-native';
import { router } from 'expo-router';
import { Text, useThemeColor } from '@/components/Themed';
import { Card, PrimaryButton } from '@/components/ui';
import { hub } from '@/components/RoomHub';
import { useRental } from '@/context/RentalContext';
import { backendUrl, list, request } from '@/lib/backend';
import { notificationDestination } from '@/lib/navigation';
import { displayText, notificationBody } from '@/lib/presentation';
import { useSaveAction } from '@/hooks/useSaveAction';

type Notice = { id: string; title: string; body: string; route?: string | null; readAt?: string | null; createdAt: string };
type Reminder = { id: string; title: string; body: string; route: string };

export default function Notifications() {
  const store = useRental();
  const [items, setItems] = useState<Notice[]>([]);
  const [loading, setLoading] = useState(!!backendUrl);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const [now, setNow] = useState<number | null>(null);
  const { saving, save } = useSaveAction(message => actionAlert('Chưa cập nhật', message));
  const muted = useThemeColor({}, 'muted');

  useEffect(() => {
    const timer = setTimeout(() => setNow(Date.now()), 0);
    return () => clearTimeout(timer);
  }, []);

  const load = useCallback(() => {
    setLoading(true);
    setError('');
    setRevision(value => value + 1);
  }, []);

  useEffect(() => {
    if (!backendUrl) return;
    let active = true;
    void list<Notice>('/notifications').then(value => { if (active) setItems(value); })
      .catch(e => { if (active) setError(e instanceof Error ? e.message : 'Không tải được thông báo.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [revision]);

  const markRead = (item: Pick<Notice, 'id' | 'readAt' | 'route'>) => save(async () => {
    if (!item.readAt && backendUrl) {
      await request(`/notifications/${item.id}/read`, 'PATCH', {});
      setItems(current => current.map(n => n.id === item.id ? { ...n, readAt: new Date().toISOString() } : n));
    }
    const destination = notificationDestination(item.route);
    if (destination) router.navigate(destination);
  });

  const markAll = () => save(async () => {
    await request('/notifications/read-all', 'PATCH', {});
    setItems(current => current.map(n => ({ ...n, readAt: n.readAt ?? new Date().toISOString() })));
    actionAlert('Đã đánh dấu toàn bộ thông báo là đã đọc');
  });

  if (backendUrl) return <FlatList
    data={items}
    keyExtractor={item => item.id}
    refreshing={loading}
    onRefresh={() => void load()}
    contentContainerStyle={hub.page}
    ListHeaderComponent={<View style={{ gap: 10 }}><Text style={hub.title}>Thông báo</Text><Text style={hub.subtitle}>Các cập nhật được lưu từ hoạt động trên máy chủ.</Text><PrimaryButton title={saving ? 'Đang cập nhật…' : 'Đánh dấu tất cả đã đọc'} tone="ghost" disabled={saving || loading || !items.some(item => !item.readAt)} onPress={() => void markAll()} />{!!error && <><Text accessibilityRole="alert">{error}</Text><PrimaryButton title="Thử lại" tone="ghost" disabled={saving} onPress={load} /></>}</View>}
    ListEmptyComponent={loading ? <Text>Đang tải thông báo…</Text> : error ? undefined : <Text>Chưa có thông báo.</Text>}
    renderItem={({ item }) => <Pressable accessibilityRole="button" disabled={saving} onPress={() => void markRead(item)}><Card><Text style={[hub.section, !item.readAt && { color: '#0866D9' }]}>{!item.readAt ? '● ' : ''}{displayText(item.title, 'Thông báo')}</Text><Text>{notificationBody(item.body)}</Text><Text style={{ color: muted, marginTop: 8 }}>{Number.isFinite(Date.parse(item.createdAt)) ? new Date(item.createdAt).toLocaleString('vi-VN') : 'Chưa rõ thời gian'}</Text></Card></Pressable>}
  />;

  const host = store.userRole === 'host';
  const invoices = store.invoices.filter(i => i.status !== 'paid' && (host || (!!store.currentTenantId && i.tenantId === store.currentTenantId)));
  const requestsList = store.inquiries.filter(i => host ? i.status === 'new' : !!store.currentUser && i.userId === store.currentUser.id && ['accepted', 'rejected'].includes(i.status));
  const contracts = store.contracts.filter(c => now !== null && c.active && c.endDate && (host || (!!store.currentTenantId && c.tenantId === store.currentTenantId)) && Date.parse(c.endDate) - now <= 30 * 86400000);
  const roomLabel = (roomId: string) => {
    const code = store.roomById(roomId)?.code;
    return code ? `Phòng ${code}` : 'Phòng chưa xác định';
  };
  const reminders: Reminder[] = [
    ...requestsList.map(i => ({ id: i.id, title: host ? 'Yêu cầu thuê mới' : i.status === 'accepted' ? 'Yêu cầu được chấp nhận' : 'Yêu cầu đã bị từ chối', body: roomLabel(i.roomId), route: '/requests' })),
    ...invoices.map(i => ({ id: i.id, title: 'Hóa đơn chưa thanh toán', body: `${roomLabel(i.roomId)} · ${i.period}`, route: `/invoice/${i.id}` })),
    ...contracts.map(c => ({ id: c.id, title: 'Hợp đồng đến hạn', body: [roomLabel(c.roomId), c.endDate].filter(Boolean).join(' · '), route: '/contracts' })),
  ];
  return <FlatList data={reminders} keyExtractor={item => item.id} contentContainerStyle={hub.page} ListHeaderComponent={<View><Text style={hub.title}>Nhắc việc</Text><Text style={hub.subtitle}>Các việc cần làm trong chế độ dùng thử.</Text></View>} ListEmptyComponent={<Text>Không có việc cần xử lý.</Text>} renderItem={({ item }) => <Pressable onPress={() => void markRead(item)}><Card><Text style={hub.section}>{item.title}</Text><Text>{item.body}</Text></Card></Pressable>} />;
}
