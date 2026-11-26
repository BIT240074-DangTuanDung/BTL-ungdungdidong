import {
  useCallback,
  useRef,
  useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { TextInput, View,
} from 'react-native';
import { Text } from './Themed';
import { Card, PrimaryButton } from './ui';
import { request } from '@/lib/backend';
import { useRental } from '@/context/RentalContext';

type PendingInvitation = {
  id: string; roomId: string; createdAt: string;
  tenant: { id: string; fullName: string; phone: string };
  room: { id: string; code: string; property: { id: string; name: string }; currentOccupantsCount?: number; maxOccupants?: number };
};

export function PendingInvitationApprovals() {
  const { refresh } = useRental();
  const [rows, setRows] = useState<PendingInvitation[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [rejecting, setRejecting] = useState('');
  const [reason, setReason] = useState('');
  const lock = useRef(false);

  const reload = useCallback(async () => {
    setError('');
    try { setRows(await request<PendingInvitation[]>('/v1/tenancies/invitations/pending')); }
    catch (e) { setError(e instanceof Error ? e.message : 'Không tải được yêu cầu vào phòng.'); }
    finally { setLoading(false); }
  }, []);

  useFocusEffect(useCallback(() => { void reload(); }, [reload]));

  async function decide(row: PendingInvitation, action: 'approved' | 'rejected') {
    if (lock.current) return;
    lock.current = true;
    setBusyId(row.id); setError(''); setMessage('');
    try {
      await request(`/v1/tenancies/invitations/${row.id}/decision`, 'POST', { action, ...(action === 'rejected' && reason.trim() ? { reason: reason.trim() } : {}) });
      setRows(previous => previous.filter(item => item.id !== row.id));
      setRejecting('');
      setReason('');
      if (action === 'approved') {
        setMessage(`Đã xác nhận ${row.tenant.fullName} vào phòng ${row.room.code}.`);
        await refresh().catch(() => setError('Đã duyệt yêu cầu. Hãy tải lại để cập nhật thông tin phòng.'));
      } else setMessage(`Đã từ chối yêu cầu vào phòng ${row.room.code}.`);
    } catch (e) { setError(e instanceof Error ? e.message : 'Chưa xử lý được yêu cầu.'); }
    finally { lock.current = false; setBusyId(''); }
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
      {row.room.maxOccupants !== undefined && <Text>Đang ở {row.room.currentOccupantsCount ?? 0}/{row.room.maxOccupants}</Text>}
      <Text>Gửi lúc {new Date(row.createdAt).toLocaleString('vi-VN')}</Text>
      <View style={{ gap: 8 }}>
        <PrimaryButton title={busyId === row.id ? 'Đang xác nhận…' : 'Xác nhận cho vào phòng'} disabled={!!busyId} onPress={() => void decide(row, 'approved')} />
        {rejecting === row.id ? <>
          <TextInput accessibilityLabel="Lý do từ chối" placeholder="Lý do từ chối (không bắt buộc)" value={reason}
            maxLength={2000} editable={!busyId} onChangeText={setReason} multiline
            style={{ padding: 10, borderWidth: 1, borderColor: '#9AAFC4', borderRadius: 8, color: '#12324B', backgroundColor: '#FFFFFF' }} />
          <PrimaryButton title={busyId === row.id ? 'Đang xử lý…' : 'Xác nhận từ chối'} tone="ghost" disabled={!!busyId} onPress={() => void decide(row, 'rejected')} />
          <PrimaryButton title="Hủy từ chối" tone="ghost" disabled={!!busyId} onPress={() => { setRejecting(''); setReason(''); }} />
        </> : <PrimaryButton title="Từ chối yêu cầu" tone="ghost" disabled={!!busyId} onPress={() => { setRejecting(row.id); setReason(''); }} />}
      </View>
    </Card>)}
    {!loading && <PrimaryButton title="Tải lại yêu cầu" tone="ghost" onPress={() => { setLoading(true); void reload(); }} />}
  </View>;
}
