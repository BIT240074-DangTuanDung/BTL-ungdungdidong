import {
  useCallback,
  useEffect,
  useRef,
  useState } from 'react';
import { Share,
  View,
} from 'react-native';
import { router } from 'expo-router';
import { Text } from './Themed';
import { Card, PrimaryButton } from './ui';
import { list, request } from '@/lib/backend';
import type { Room } from '@/lib/types';

type Decision = 'approved' | 'rejected' | 'revoked';
type Invitation = {
  id: string;
  status: 'open' | 'pending' | Decision;
  createdAt: string;
  expiresAt: string;
  tenant: { id: string; fullName: string } | null;
  roommate?: boolean;
};
type Resident = { id: string; tenant: { fullName: string; phone: string } };
const labels = { open: 'Chưa có người nhận', pending: 'Chờ xác nhận', approved: 'Đã xác nhận', rejected: 'Đã từ chối', revoked: 'Đã thu hồi' };
const dateTime = (value: string) => new Date(value).toLocaleString('vi-VN');
const heading = { fontSize: 18, fontWeight: '700' as const };

export function RoomInvitations({ room, refreshRoom }: { room: Room; refreshRoom: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [now, setNow] = useState(Date.now);
  const [loaded, setLoaded] = useState(false);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [residents, setResidents] = useState<Resident[]>([]);
  const [issued, setIssued] = useState<(Invitation & { code: string }) | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const locked = useRef(false);
  const base = '/v1/tenancies/rooms/' + room.id;

  const reload = useCallback(async () => {
    const [rows, people] = await Promise.all([list<Invitation>(base + '/invitations'), list<Resident>(base + '/residents')]);
    setInvitations(rows);
    setResidents(people);
    setIssued(current => current && rows.some(row => row.id === current.id && row.status === 'open'
      && Date.parse(row.expiresAt) > Date.now()) ? current : null);
    setLoaded(true);
  }, [base]);

  const run = useCallback(async (operation: () => Promise<void>) => {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setError('');
    setMessage('');
    try { await operation(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Chưa thực hiện được. Vui lòng tải lại.'); }
    finally { locked.current = false; setBusy(false); }
  }, []);

  useEffect(() => {
    if (!open) return;
    const timer = setInterval(() => setNow(Date.now()), 1000 * 30);
    return () => clearInterval(timer);
  }, [open]);

  async function issue() {
    const row = await request<Invitation & { code: string }>(base + '/invitations', 'POST', {});
    setIssued(row);
    setInvitations(previous => [row, ...previous]);
    setMessage('Đã tạo mã. Hãy sao chép hoặc chia sẻ trước khi rời trang.');
  }
  async function decide(id: string, action: Decision) {
    await request('/v1/tenancies/invitations/' + id + '/decision', 'POST', { action });
    setInvitations(previous => previous.map(row => row.id === id ? { ...row, status: action } : row));
    setIssued(current => current?.id === id ? null : current);
    setMessage(labels[action] + '.');
    await reload();
    if (action === 'approved') await refreshRoom();
  }
  const hasSpace = room.status !== 'maintenance' && Math.max(room.currentOccupantsCount, residents.length) < room.maxOccupants;
  if (!open) return <PrimaryButton title="Thêm người thuê / Quản lý mã mời" onPress={() => {
    setOpen(true);
    setNow(Date.now());
    void run(reload);
  }} />;
  return <Card>
    <View style={{ gap: 12 }}>
      <Text style={heading}>Người thuê phòng {room.code}</Text>
      {loaded && (residents.length ? residents.map(person => <Text key={person.id}>{person.tenant.fullName} · {person.tenant.phone}</Text>)
        : <Text>Chưa có người thuê được liên kết.</Text>)}
      <PrimaryButton title="Tạo mã mời" disabled={busy || !loaded || !hasSpace} onPress={() => void run(issue)} />
      {!hasSpace && <Text>{room.status === 'maintenance' ? 'Phòng đang bảo trì.' : 'Phòng đã đủ người ở.'}</Text>}
      {issued && Date.parse(issued.expiresAt) > now && <Card>
        <Text>Mã mời · Dùng một lần · Hết hạn {dateTime(issued.expiresAt)}</Text>
        <Text selectable style={{ fontSize: 17, fontWeight: '700', marginVertical: 10 }}>{issued.code}</Text>
        <PrimaryButton title="Chia sẻ mã" tone="ghost" disabled={busy} onPress={() => void run(async () => {
          if (Date.parse(issued.expiresAt) <= Date.now()) { await reload(); throw new Error('Mã đã hết hạn.'); }
          await Share.share({ message: 'Mã mời ThuêTrọ cho phòng ' + room.code + ': ' + issued.code });
        })} />
      </Card>}
      <Text style={heading}>Mã mời và yêu cầu</Text>
      <PrimaryButton title={busy ? 'Đang xử lý…' : 'Tải lại danh sách'} tone="ghost" disabled={busy} onPress={() => void run(reload)} />
      {message ? <Text accessibilityLiveRegion="polite">{message}</Text> : null}
      {error ? <Text accessibilityRole="alert" style={{ color: '#9C2630' }}>{error}</Text> : null}
      {loaded && !invitations.length && <Text>Phòng chưa có mã mời.</Text>}
      {invitations.map(row => {
        const actionable = row.status === 'open' || row.status === 'pending';
        const expired = actionable && Date.parse(row.expiresAt) <= now;
        return <Card key={row.id}>
          <View style={{ gap: 8 }}>
            <Text style={{ fontWeight: '700' }}>{row.tenant?.fullName ?? 'Mã mời'} · {expired ? 'Đã hết hạn' : labels[row.status] ?? 'Chưa rõ trạng thái'}</Text>
            <Text>Tạo {dateTime(row.createdAt)} · Hạn {dateTime(row.expiresAt)}</Text>
            {row.status === 'pending' && !expired && <>
              <PrimaryButton title="Xác nhận vào ở" disabled={busy || !hasSpace} onPress={() => void run(() => decide(row.id, 'approved'))} />
              <PrimaryButton title="Từ chối yêu cầu" tone="ghost" disabled={busy} onPress={() => void run(() => decide(row.id, 'rejected'))} />
            </>}
            {row.status === 'approved' && row.roommate && <Text>Đã thêm người ở cùng vào danh sách lưu trú.</Text>}
            {row.status === 'approved' && !row.roommate && row.tenant?.id && <PrimaryButton title="Hồ sơ thuê phòng" tone="ghost" onPress={() => router.push({ pathname: '/rental/[id]', params: { id: room.id } })} />}
            {actionable && !expired && <PrimaryButton title="Thu hồi mã" tone="ghost" disabled={busy} onPress={() => void run(() => decide(row.id, 'revoked'))} />}
          </View>
        </Card>;
      })}
    </View>
  </Card>;
}
