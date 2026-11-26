import {
  useCallback,
  useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { View,
} from 'react-native';
import { Text } from './Themed';
import { Card, PrimaryButton } from './ui';
import { list, request } from '@/lib/backend';
import { useRental } from '@/context/RentalContext';
import { useSaveAction } from '@/hooks/useSaveAction';

type DepartureRequest = {
  id: string; roomId: string; requesterTenant: { fullName: string };
  departingTenant: { fullName: string }; reason: string;
  room: { code: string; property: { name: string } };
};

export function DepartureRequestsInbox() {
  const { refresh } = useRental();
  const [rows, setRows] = useState<DepartureRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const { saving: busy, save } = useSaveAction(setError);
  const reload = useCallback(async () => {
    setError('');
    try { setRows(await list<DepartureRequest>('/v1/tenancies/departure-requests')); }
    catch (e) { setError(e instanceof Error ? e.message : 'Không tải được yêu cầu chuyển đi.'); }
    finally { setLoading(false); }
  }, []);
  useFocusEffect(useCallback(() => { void reload(); }, [reload]));

  function decide(item: DepartureRequest, status: 'accepted' | 'rejected') {
    return save(async () => {
      setError(''); setMessage('');
      await request(`/v1/tenancies/departure-requests/${item.id}`, 'PATCH', { status, decisionNote: '' });
      setRows(previous => previous.filter(row => row.id !== item.id));
      setMessage(status === 'accepted' ? `${item.departingTenant.fullName} đã được gỡ khỏi phòng ${item.room.code}.` : 'Đã từ chối yêu cầu chuyển đi.');
      if (status === 'accepted') await refresh().catch(() => setError('Đã lưu quyết định. Hãy tải lại để cập nhật thông tin phòng.'));
    });
  }

  return <View style={{ gap: 10, marginBottom: 18 }}>
    <Text style={{ fontSize: 20, fontWeight: '800' }}>Yêu cầu người chuyển đi {rows.length ? `(${rows.length})` : ''}</Text>
    {loading ? <Text>Đang tải yêu cầu…</Text> : rows.length === 0 && !error ? <Card><Text>Chưa có yêu cầu chuyển đi cần xử lý.</Text></Card> : null}
    {message ? <Text accessibilityLiveRegion="polite" style={{ color: '#16804A' }}>{message}</Text> : null}
    {error ? <Text accessibilityRole="alert" style={{ color: '#B42318' }}>{error}</Text> : null}
    {rows.map(item => <Card key={item.id}>
      <Text style={{ fontSize: 17, fontWeight: '800' }}>{item.departingTenant.fullName} muốn chuyển đi</Text>
      <Text>{item.room.property.name} · Phòng {item.room.code}</Text>
      <Text>Yêu cầu từ: {item.requesterTenant.fullName}</Text>
      {item.reason ? <Text>Ghi chú: {item.reason}</Text> : null}
      <View style={{ gap: 8 }}>
        <PrimaryButton title={busy ? 'Đang xử lý…' : 'Xác nhận đã chuyển đi, gỡ khỏi phòng'} disabled={busy} onPress={() => void decide(item, 'accepted')} />
        <PrimaryButton title="Từ chối" tone="ghost" disabled={busy} onPress={() => void decide(item, 'rejected')} />
      </View>
    </Card>)}
    {!loading && <PrimaryButton title="Tải lại yêu cầu" tone="ghost" disabled={busy} onPress={() => { setLoading(true); void reload(); }} />}
  </View>;
}
