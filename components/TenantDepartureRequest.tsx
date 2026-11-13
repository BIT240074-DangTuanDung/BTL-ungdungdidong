import {
  useCallback,
  useEffect,
  useState } from 'react';
import { Pressable,
  View,
} from 'react-native';
import { Text, TextInput } from './Themed';
import { Card, PrimaryButton } from './ui';
import type { Room } from '@/lib/types';
import { BackendError, list, request } from '@/lib/backend';

type Resident = { tenant: { id: string; fullName: string } };
type DepartureRequest = { id: string; roomId: string; departingTenantId: string; status: string; decisionNote?: string | null; departingTenant: { fullName: string }; room: { code: string } };
const statusLabels: Record<string, string> = { pending: 'Đang chờ chủ trọ xác nhận', accepted: 'Đã được xác nhận, người thuê đã được gỡ khỏi phòng', rejected: 'Chủ trọ chưa xác nhận yêu cầu' };

export function TenantDepartureRequest({ room, tenantId }: { room: Room; tenantId?: string }) {
  const [residents, setResidents] = useState<Resident[]>([]);
  const [requests, setRequests] = useState<DepartureRequest[]>([]);
  const [selected, setSelected] = useState('');
  const [reason, setReason] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [authorized, setAuthorized] = useState(true);

  const reload = useCallback(async () => {
    setError('');
    try {
      const [people, sent] = await Promise.all([
        list<Resident>(`/v1/tenancies/rooms/${room.id}/residents`),
        list<DepartureRequest>('/v1/tenancies/departure-requests/me'),
      ]);
      setResidents(people);
      setAuthorized(true);
      setRequests(sent.filter(item => item.roomId === room.id));
      setSelected(current => current || people.find(item => item.tenant.id === tenantId)?.tenant.id || people[0]?.tenant.id || '');
    } catch (e) {
      if (e instanceof BackendError && e.status === 404) { setAuthorized(false); return; }
      setError(e instanceof Error ? e.message : 'Không tải được danh sách người ở.');
    }
    finally { setLoading(false); }
  }, [room.id, tenantId]);

  useEffect(() => { void Promise.resolve().then(reload); }, [reload]);
  if (!authorized) return null;

  const activeRequest = requests.find(item => item.departingTenantId === selected && item.status === 'pending');
  async function submit() {
    if (!selected || busy || activeRequest) return;
    setBusy(true); setError(''); setMessage('');
    try {
      await request(`/v1/tenancies/rooms/${room.id}/departure-requests`, 'POST', { departingTenantId: selected, reason: reason.trim() });
      setMessage('Đã gửi yêu cầu. Chủ trọ sẽ xác nhận trước khi cập nhật danh sách người ở.');
      setReason(''); await reload();
    } catch (e) { setError(e instanceof Error ? e.message : 'Chưa gửi được yêu cầu.'); }
    finally { setBusy(false); }
  }

  return <Card>
    <View style={{ gap: 10 }}>
      <Text style={{ fontSize: 18, fontWeight: '800' }}>Báo người chuyển đi</Text>
      <Text>Chọn thành viên sẽ chuyển khỏi phòng. Chủ trọ xác nhận xong mới gỡ tên và cập nhật số người ở.</Text>
      {loading ? <Text>Đang tải danh sách người ở…</Text> : residents.map(person => <Pressable key={person.tenant.id} onPress={() => setSelected(person.tenant.id)} accessibilityRole="radio" accessibilityState={{ checked: selected === person.tenant.id }} style={{ borderWidth: 1, borderColor: selected === person.tenant.id ? '#0866D9' : '#D5E0ED', borderRadius: 10, padding: 12 }}>
        <Text style={{ fontWeight: '700' }}>{selected === person.tenant.id ? '● ' : '○ '}{person.tenant.fullName}{person.tenant.id === tenantId ? ' (bạn)' : ''}</Text>
      </Pressable>)}
      {!loading && residents.length < 2 ? <Text>Phòng hiện không có thành viên khác để báo chuyển đi.</Text> : null}
      {residents.length > 1 && <>
        <TextInput value={reason} onChangeText={setReason} placeholder="Ghi chú thêm (không bắt buộc)" placeholderTextColor="#687385" multiline style={{ minHeight: 72, borderWidth: 1, borderColor: '#D5E0ED', borderRadius: 10, padding: 12, color: '#17243B', textAlignVertical: 'top' }} />
        <PrimaryButton title={busy ? 'Đang gửi…' : activeRequest ? 'Yêu cầu đang chờ xác nhận' : 'Gửi yêu cầu chuyển đi'} disabled={busy || !selected || !!activeRequest} onPress={() => void submit()} />
      </>}
      {requests.map(item => <Text key={item.id} style={{ color: item.status === 'accepted' ? '#16804A' : undefined }}>{item.departingTenant.fullName}: {statusLabels[item.status] ?? item.status}{item.decisionNote ? ` · ${item.decisionNote}` : ''}</Text>)}
      {!loading && <PrimaryButton title="Tải lại trạng thái" tone="ghost" disabled={busy} onPress={() => { setLoading(true); void reload(); }} />}
      {message ? <Text accessibilityLiveRegion="polite" style={{ color: '#16804A' }}>{message}</Text> : null}
      {error ? <Text accessibilityRole="alert" style={{ color: '#B42318' }}>{error}</Text> : null}
    </View>
  </Card>;
}
