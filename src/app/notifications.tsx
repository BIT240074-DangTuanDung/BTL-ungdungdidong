import {
  useCallback,
  useEffect,
  useState } from 'react';
import { Alert,
  FlatList,
  Pressable,
  View,
} from 'react-native';
import { router } from 'expo-router';
import { Text, useThemeColor } from '@/components/Themed';
import { Card, PrimaryButton } from '@/components/ui';
import { hub } from '@/components/RoomHub';
import { useRental } from '@/context/RentalContext';
import { backendUrl, list, request } from '@/lib/backend';

type Notice = { id: string; title: string; body: string; route?: string | null; readAt?: string | null; createdAt: string };
type Reminder = { id: string; title: string; body: string; route: string };

export default function Notifications() {
  const store = useRental();
  const [items, setItems] = useState<Notice[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [now, setNow] = useState<number | null>(null);
  const muted = useThemeColor({}, 'muted');

  useEffect(() => {
    const timer = setTimeout(() => setNow(Date.now()), 0);
    return () => clearTimeout(timer);
  }, []);

  const load = useCallback(async () => {
    if (!backendUrl) return;
    setLoading(true);
    setError('');
    try { setItems(await list<Notice>('/notifications')); }
    catch (e) { setError(e instanceof Error ? e.message : 'Không tải được thông báo.'); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => {
    if (!backendUrl) return;
    let active = true;
    void list<Notice>('/notifications').then(value => { if (active) setItems(value); }).catch(e => { if (active) setError(e instanceof Error ? e.message : 'Không tải được thông báo.'); });
    return () => { active = false; };
  }, []);

  const markRead = async (item: Notice) => {
    if (!item.readAt && backendUrl) {
      try {
        await request(`/notifications/${item.id}/read`, 'PATCH', {});
        setItems(current => current.map(n => n.id === item.id ? { ...n, readAt: new Date().toISOString() } : n));
      } catch (e) { Alert.alert('Chưa cập nhật', e instanceof Error ? e.message : 'Không đánh dấu đã đọc được.'); return; }
    }
    if (item.route) router.push(item.route as never);
  };

  const markAll = async () => {
    try { await request('/notifications/read-all', 'PATCH', {}); setItems(current => current.map(n => ({ ...n, readAt: n.readAt ?? new Date().toISOString() }))); }
    catch (e) { Alert.alert('Chưa cập nhật', e instanceof Error ? e.message : 'Không đánh dấu đã đọc được.'); }
  };

  if (backendUrl) return <FlatList
    data={items}
    keyExtractor={item => item.id}
    refreshing={loading}
    onRefresh={() => void load()}
    contentContainerStyle={hub.page}
    ListHeaderComponent={<View style={{ gap: 10 }}><Text style={hub.title}>Thông báo</Text><Text style={hub.subtitle}>Các cập nhật được lưu từ hoạt động trên máy chủ.</Text><PrimaryButton title="Đánh dấu tất cả đã đọc" tone="ghost" disabled={loading || !items.some(item => !item.readAt)} onPress={() => void markAll()} />{!!error && <Text accessibilityRole="alert">{error}</Text>}</View>}
    ListEmptyComponent={<Text>{loading ? 'Đang tải…' : 'Chưa có thông báo.'}</Text>}
    renderItem={({ item }) => <Pressable onPress={() => void markRead(item)}><Card><Text style={[hub.section, !item.readAt && { color: '#0866D9' }]}>{!item.readAt ? '● ' : ''}{item.title}</Text><Text>{item.body}</Text><Text style={{ color: muted, marginTop: 8 }}>{new Date(item.createdAt).toLocaleString('vi-VN')}</Text></Card></Pressable>}
  />;

  const host = store.userRole === 'host';
  const invoices = store.invoices.filter(i => i.status !== 'paid' && (host || (!!store.currentTenantId && i.tenantId === store.currentTenantId)));
  const requestsList = store.inquiries.filter(i => host ? i.status === 'new' : !!store.currentUser && i.userId === store.currentUser.id && ['accepted', 'rejected'].includes(i.status));
  const contracts = store.contracts.filter(c => now !== null && c.active && c.endDate && (host || (!!store.currentTenantId && c.tenantId === store.currentTenantId)) && Date.parse(c.endDate) - now <= 30 * 86400000);
  const reminders: Reminder[] = [
    ...requestsList.map(i => ({ id: i.id, title: host ? 'Yêu cầu thuê mới' : i.status === 'accepted' ? 'Yêu cầu được chấp nhận' : 'Yêu cầu đã bị từ chối', body: `Phòng ${store.roomById(i.roomId)?.code}`, route: '/requests' })),
    ...invoices.map(i => ({ id: i.id, title: 'Hóa đơn chưa thanh toán', body: `Phòng ${store.roomById(i.roomId)?.code} · ${i.period}`, route: `/invoice/${i.id}` })),
    ...contracts.map(c => ({ id: c.id, title: 'Hợp đồng đến hạn', body: `Phòng ${store.roomById(c.roomId)?.code} · ${c.endDate}`, route: '/contracts' })),
  ];
  return <FlatList data={reminders} keyExtractor={item => item.id} contentContainerStyle={hub.page} ListHeaderComponent={<View><Text style={hub.title}>Nhắc việc</Text><Text style={hub.subtitle}>Các việc suy ra từ dữ liệu demo trên thiết bị.</Text></View>} ListEmptyComponent={<Text>Không có việc cần xử lý.</Text>} renderItem={({ item }) => <Pressable onPress={() => router.push(item.route as never)}><Card><Text style={hub.section}>{item.title}</Text><Text>{item.body}</Text></Card></Pressable>} />;
}
