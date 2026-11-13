import {
  useCallback,
  useState } from 'react';
import { useFocusEffect,
  router } from 'expo-router';
import { Pressable,
  View,
} from 'react-native';
import { Text } from './Themed';
import { Card } from './ui';
import { useRental } from '@/context/RentalContext';
import { request } from '@/lib/backend';
import { hub } from './RoomHub';

type Stay = { id: string; startedAt: string; endedAt: string | null; room: { id: string; code: string; property: { name: string; address: string } } };
type Invitation = { id: string; status: string; expiresAt: string; room: { code: string; property: { name: string } } };
const invitationLabels: Record<string, string> = { pending: 'Chờ chủ trọ xác nhận', approved: 'Đã được xác nhận', rejected: 'Đã từ chối', revoked: 'Đã thu hồi', open: 'Chưa sử dụng' };

export function TenantRentalSummary() {
  const store = useRental();
  const { refresh } = store;
  const [stays, setStays] = useState<Stay[]>([]);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  useFocusEffect(useCallback(() => {
    let active = true;
    setLoading(true); setError('');
    void Promise.all([
      request<Stay[]>('/v1/tenancies/me'),
      request<Invitation[]>('/v1/tenancies/me/invitations'),
      refresh(),
    ]).then(([rows, requests]) => {
      if (!active) return;
      setStays(rows.filter(row => !row.endedAt));
      setInvitations(requests.filter(row => ['pending', 'rejected'].includes(row.status)));
    }).catch(e => { if (active) setError(e instanceof Error ? e.message : 'Chưa tải được thông tin thuê trọ.'); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [refresh]));

  return <View style={{ gap: 10 }}>
    <Text style={hub.title}>Phòng trọ của tôi</Text>
    {loading ? <Text>Đang tải thông tin thuê trọ…</Text> : null}
    {error ? <Text accessibilityRole="alert" style={{ color: '#B42318' }}>{error}</Text> : null}
    {!loading && stays.length === 0 && !error ? <Card><Text>Bạn chưa có phòng đang thuê. Sau khi chủ trọ xác nhận mã mời, phòng sẽ hiện ở đây.</Text></Card> : null}
    {stays.map(stay => <Pressable key={stay.id} accessibilityRole="button" onPress={() => router.push({ pathname: '/room/[id]', params: { id: stay.room.id } })}>
      <Card><Text style={{ fontSize: 18, fontWeight: '800' }}>Phòng {stay.room.code} · {stay.room.property.name}</Text><Text>{stay.room.property.address}</Text><Text>Ngày bắt đầu: {new Date(stay.startedAt).toLocaleDateString('vi-VN')}</Text><Text style={{ color: '#0968CF', fontWeight: '700' }}>Chạm để xem chi tiết phòng</Text></Card>
    </Pressable>)}
    {invitations.map(row => <Card key={row.id}><Text style={{ fontWeight: '700' }}>Mã mời · {row.room.property.name} · Phòng {row.room.code}</Text><Text>{invitationLabels[row.status] ?? row.status}</Text></Card>)}
  </View>;
}
