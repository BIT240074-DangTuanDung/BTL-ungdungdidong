import {
  useCallback,
  useState } from 'react';
import { useFocusEffect,
  router } from 'expo-router';
import { View,
} from 'react-native';
import { Text } from './Themed';
import { Card, PrimaryButton } from './ui';
import { request } from '@/lib/backend';
import { useRental } from '@/context/RentalContext';

type PendingInvitation = {
  id: string; roomId: string; createdAt: string;
  tenant: { id: string; fullName: string; phone: string };
  room: { id: string; code: string; property: { id: string; name: string } };
};

export function PendingInvitationApprovals() {
  const { refresh } = useRental();
  const [rows, setRows] = useState<PendingInvitation[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const reload = useCallback(async () => {
    setError('');
    try { setRows(await request<PendingInvitation[]>('/v1/tenancies/invitations/pending')); }
    catch (e) { setError(e instanceof Error ? e.message : 'Không tải được yêu cầu vào phòng.'); }
    finally { setLoading(false); }
  }, []);

  useFocusEffect(useCallback(() => { void reload(); }, [reload]));

  async function decide(row: PendingInvitation, action: 'approved' | 'rejected') {
    setBusyId(row.id); setError(''); setMessage('');
    try {
      await request(`/v1/tenancies/invitations/${row.id}/decision`, 'POST', { action });
      setRows(previous => previous.filter(item => item.id !== row.id));
      if (action === 'approved') {
        await refresh();
        setMessage(`Đã xác nhận ${row.tenant.fullName} vào phòng ${row.room.code}.`);
        router.push({ pathname: '/room/[id]', params: { id: row.roomId } });
      } else setMessage(`Đã từ chối yêu cầu vào phòng ${row.room.code}.`);
    } catch (e) { setError(e instanceof Error ? e.message : 'Chưa xử lý được yêu cầu.'); }
    finally { setBusyId(''); }
  }

  return <View style={{ gap: 10, marginBottom: 18 }}>
    <Text style={{ fontSize: 20, fontWeight: '800' }}>Yêu cầu vào phòng {rows.length ? `(${rows.length})` : ''}</Text>
    {loading ? <Text>Đang tải yêu cầu…</Text> : rows.length === 0 && !error ? <Card><Text>Chưa có yêu cầu nào cần xác nhận.</Text></Card> : null}
    {message ? <Text accessibilityLiveRegion="polite" style={{ color: '#16804A' }}>{message}</Text> : null}
    {error ? <Text accessibilityRole="alert" style={{ color: '#B42318' }}>{error}</Text> : null}
    {rows.map(row => <Card key={row.id}>
      <Text style={{ fontSize: 17, fontWeight: '800' }}>{row.tenant.fullName}</Text>
      <Text>{row.tenant.phone}</Text>
      <Text>{row.room.property.name} · Phòng {row.room.code}</Text>
      <Text>Gửi lúc {new Date(row.createdAt).toLocaleString('vi-VN')}</Text>
      <View style={{ gap: 8 }}>
        <PrimaryButton title={busyId === row.id ? 'Đang xác nhận…' : 'Xác nhận cho vào phòng'} disabled={!!busyId} onPress={() => void decide(row, 'approved')} />
        <PrimaryButton title="Từ chối yêu cầu" tone="ghost" disabled={!!busyId} onPress={() => void decide(row, 'rejected')} />
      </View>
    </Card>)}
    {!loading && <PrimaryButton title="Tải lại yêu cầu" tone="ghost" onPress={() => { setLoading(true); void reload(); }} />}
  </View>;
}
