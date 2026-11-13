import {
  router,
  useFocusEffect } from 'expo-router';
import { useCallback,
  useRef,
  useState } from 'react';
import { ScrollView,
  } from 'react-native';
import { Text,
  TextInput,
} from '@/components/Themed';
import { Card, PrimaryButton } from '@/components/ui';
import { hub } from '@/components/RoomHub';
import { useRental } from '@/context/RentalContext';
import { backendUrl, list, request } from '@/lib/backend';

const base = '/v1/tenancies';
const returnTo = '/auth/invitation';
type Room = { code: string; property: { name: string; address: string; owner: {
  landlordProfile: { displayName: string; publicPhone: string | null } | null } } };
type Residency = { id: string; startedAt: string; endedAt: string | null; room: Room };
const labels = { pending: 'Chờ chủ trọ xác nhận', approved: 'Đã xác nhận', rejected: 'Đã từ chối', revoked: 'Đã thu hồi' };
type Invitation = { id: string; status: keyof typeof labels; expiresAt: string; room: Room };
const formatTime = (time: string) => new Date(time).toLocaleString('vi-VN');

function RoomInfo({ room }: { room: Room }) {
  const profile = room.property.owner.landlordProfile;
  return <>
    <Text style={hub.section}>Phòng {room.code} · {room.property.name}</Text>
    <Text>{room.property.address}</Text>
    {profile && <Text>Chủ trọ: {profile.displayName}{profile.publicPhone ? ' · ' + profile.publicPhone : ''}</Text>}
  </>;
}

export default function InvitationScreen() {
  const { currentUser } = useRental();
  const [code, setCode] = useState('');
  if (!backendUrl) return <Text style={hub.page}>Cần kết nối máy chủ để dùng mã mời.</Text>;
  if (currentUser && currentUser.role !== 'tenant') return <Text style={hub.page}>Mã mời dành cho tài khoản người thuê.</Text>;
  return <InvitationForm key={currentUser?.id ?? 'guest'} signedIn={!!currentUser} code={code} setCode={setCode} />;
}

function InvitationForm({ signedIn, code, setCode }: { signedIn: boolean; code: string; setCode: (code: string) => void }) {
  const [records, setRecords] = useState<{ stays: Residency[]; invites: Invitation[]; checked: number } | null>(null);
  const [preview, setPreview] = useState<{ room: Room; expiresAt: string } | null>(null);
  const [error, setError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const generation = useRef(0);
  const reload = useCallback(async () => {
    const version = ++generation.current;
    try {
      const [stays, invites] = await Promise.all([list<Residency>(base + '/me'), list<Invitation>(base + '/me/invitations')]);
      if (version === generation.current) {
        setRecords({ stays, invites, checked: Date.now() });
        setLoadError('');
      }
    } catch (e) {
      if (version === generation.current) setLoadError(e instanceof Error ? e.message : 'Chưa tải được dữ liệu phòng.');
    }
  }, []);
  useFocusEffect(useCallback(() => {
    if (!signedIn) return;
    void reload();
    return () => { generation.current++; };
  }, [reload, signedIn]));

  async function submit() {
    if (lock.current) return;
    const value = code.trim().toLowerCase();
    if (!/^[a-f0-9]{32}$/.test(value)) {
      setError('Mã gồm 32 ký tự. Hãy dán nguyên mã do chủ trọ gửi.');
      return;
    }
    lock.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (!preview) {
        setPreview(await request(base + '/invitations/preview', 'POST', { code: value }));
      } else {
        await request(base + '/invitations/claim', 'POST', { code: value });
        setPreview(null);
        setCode('');
        setNotice('Đã gửi yêu cầu. Chủ trọ sẽ xác nhận trước khi bạn vào ở.');
        await reload();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Chưa xử lý được mã mời.');
      setPreview(null);
      await reload();
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const active = records?.stays.find(stay => !stay.endedAt);
  return <ScrollView contentContainerStyle={hub.page} keyboardShouldPersistTaps="handled">
    {active && <Card><Text style={hub.price}>Phòng đang thuê</Text><RoomInfo room={active.room} />
      <Text>Ngày vào ở: {new Date(active.startedAt).toLocaleDateString('vi-VN')}</Text></Card>}
    {records && !active && <Card><Text style={hub.section}>Bạn chưa có phòng đang thuê</Text>
      <PrimaryButton title="Tiếp tục tìm phòng" tone="ghost" onPress={() => router.replace('/(tabs)')} /></Card>}
    {!active && <Card>
      <Text style={hub.section}>Nhập mã mời từ chủ trọ</Text>
      <TextInput accessibilityLabel="Mã mời" placeholder="Dán mã mời 32 ký tự" placeholderTextColor="#343F50"
        value={code} editable={!busy} autoCapitalize="none" autoCorrect={false}
        onChangeText={value => { setCode(value); setPreview(null); setError(''); setNotice(''); }}
        style={{ color: '#122138', backgroundColor: '#fff', borderWidth: 1, borderColor: '#B9C9DC', borderRadius: 10, padding: 12, marginVertical: 10 }} />
      {preview && <><RoomInfo room={preview.room} /><Text>Mã hết hạn: {formatTime(preview.expiresAt)}</Text></>}
      {signedIn ? <PrimaryButton disabled={busy || !records} title={busy ? 'Đang xử lý…' : preview ? 'Gửi yêu cầu vào ở' : 'Xem trước thông tin phòng'} onPress={() => void submit()} />
        : <><PrimaryButton title="Đăng nhập để tiếp tục" onPress={() => router.push({ pathname: '/auth/login', params: { returnTo } })} />
          <PrimaryButton title="Tạo tài khoản người thuê" tone="ghost" onPress={() => router.push({ pathname: '/auth/register', params: { role: 'tenant', returnTo } })} /></>}
    </Card>}
    {!!error && <Text accessibilityRole="alert">{error}</Text>}
    {!!notice && <Text accessibilityLiveRegion="polite">{notice}</Text>}
    {signedIn && <>
      <PrimaryButton disabled={busy} title="Cập nhật trạng thái" tone="ghost" onPress={() => void reload()} />
      {!!loadError && <Text accessibilityRole="alert">{loadError}</Text>}
      {!!records?.invites.length && <Text style={hub.section}>Yêu cầu đã gửi</Text>}
      {records?.invites.map(row => <Card key={row.id}><Text>Phòng {row.room.code} · {row.room.property.name}</Text>
        <Text style={hub.price}>{row.status === 'pending' && Date.parse(row.expiresAt) <= records.checked ? 'Đã hết hạn' : labels[row.status]}</Text></Card>)}
      {records?.stays.filter(stay => stay.endedAt).map(stay => <Card key={stay.id}><RoomInfo room={stay.room} />
        <Text>Đã chuyển đi ngày {new Date(stay.endedAt!).toLocaleDateString('vi-VN')}</Text></Card>)}
    </>}
  </ScrollView>;
}
