import {
  useCallback,
  useEffect,
  useState } from 'react';
import { useFocusEffect,
  router } from 'expo-router';
import { View } from 'react-native';
import { Text } from './Themed';
import { Card, PrimaryButton } from './ui';
import { useRental } from '@/context/RentalContext';
import { BackendError, list, request } from '@/lib/backend';
import { hub } from './RoomHub';
import { useReferralTime } from './ReferralHub';
import { useBackendFeatures } from './FeatureAccess';
import { ContractSigningLink } from './ContractSigningPanel';

type Stay = { id: string; startedAt: string; endedAt: string | null; room: { id: string; code: string; property: { name: string; address: string } } };
type Invitation = { id: string; status: string; expiresAt: string; room: { code: string; property: { name: string } } };
const invitationLabels: Record<string, string> = { pending: 'Chờ chủ trọ xác nhận', approved: 'Đã được xác nhận', rejected: 'Đã từ chối', revoked: 'Đã thu hồi', open: 'Chưa sử dụng' };

export function TenantRentalSummary({ revision = 0, onActiveChange }: { revision?: number; onActiveChange?: (active: boolean) => void } = {}) {
  const { currentUser } = useRental();
  if (currentUser?.role !== 'tenant') return null;
  return <RentalSummary key={currentUser.id} revision={revision} onActiveChange={onActiveChange} />;
}

function RentalSummary({ revision, onActiveChange }: { revision: number; onActiveChange?: (active: boolean) => void }) {
  const features = useBackendFeatures();
  const { currentUser, currentTenantId, contracts = [], inquiries = [], rooms = [], properties = [], dataLoading, dataError } = useRental();
  const [stays, setStays] = useState<Stay[] | null>(null);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [unauthorized, setUnauthorized] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [finishedAttempt, setFinishedAttempt] = useState<string>();
  const attemptKey = revision + ':' + attempt;
  const loading = finishedAttempt !== attemptKey;

  useFocusEffect(useCallback(() => {
    let active = true;
    setFinishedAttempt(undefined);
    setErrors([]);
    void Promise.allSettled([
      list<Stay>('/v1/tenancies/me'),
      request<Invitation[]>('/v1/tenancies/me/invitations'),
    ]).then(([rows, requests]) => {
      if (!active) return;
      const expired = [rows, requests].some(result => result.status === 'rejected'
        && result.reason instanceof BackendError && result.reason.status === 401);
      setUnauthorized(expired);
      if (expired) {
        setStays(null);
        setInvitations([]);
        setErrors(['Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.']);
      } else {
        if (rows.status === 'fulfilled') setStays(rows.value);
        setInvitations(requests.status === 'fulfilled' ? requests.value.filter(row => ['pending', 'rejected'].includes(row.status)) : []);
        const failures = [
          rows.status === 'rejected' ? describeFailure('Chưa tải được phòng đang thuê', rows.reason) : '',
          requests.status === 'rejected' ? describeFailure('Chưa tải được mã mời', requests.reason) : '',
        ];
        setErrors(failures.filter(Boolean));
      }
      setFinishedAttempt(attemptKey);
    });
    return () => { active = false; };
  }, [attemptKey]));

  const tenantId = currentTenantId ?? currentUser?.tenantId;
  const ownContracts = tenantId && !unauthorized && !features?.roomRentalBilling ? contracts.filter(row => row.tenantId === tenantId) : [];
  const activeContracts = ownContracts.filter(row => row.active);
  const activeStays = stays?.filter(row => !row.endedAt) ?? [];
  const knownRooms = new Set(activeStays.map(row => row.room.id));
  const additionalRooms = activeContracts.filter(row => !knownRooms.has(row.roomId)).flatMap(contract => {
    const room = rooms.find(row => row.id === contract.roomId);
    const property = properties.find(row => row.id === room?.propertyId);
    return room && property ? [{ id: contract.id, startedAt: contract.startDate, endedAt: null,
      room: { id: room.id, code: room.code, property } }] : [];
  });
  const openInquiries = inquiries.filter(row => row.userId === currentUser?.id && ['new', 'contacted'].includes(row.status));
  const now = useReferralTime(invitations.filter(row => row.status === 'pending').map(row => row.expiresAt));
  const awaitingInvitation = invitations.some(row => row.status === 'pending' && Date.parse(row.expiresAt) > now);
  const roomCards = [...activeStays, ...additionalRooms];
  const hasActiveRoom = roomCards.length > 0 || activeContracts.length > 0;
  useEffect(() => { onActiveChange?.(hasActiveRoom); }, [hasActiveRoom, onActiveChange]);
  const showStatus = !loading && stays !== null && !dataLoading && !dataError && !errors.length
    && roomCards.length === 0 && !activeContracts.length;

  return <View style={{ gap: 10 }}>
    <Text style={hub.section}>Phòng trọ của tôi</Text>
    {loading ? <Text>Đang tải thông tin thuê trọ…</Text> : null}
    {errors.length > 0 ? <Card>
      <Text accessibilityRole="alert" style={{ color: '#B42318' }}>{errors.join('\n')}</Text>
      <PrimaryButton title="Thử lại" tone="ghost" disabled={loading} onPress={() => setAttempt(value => value + 1)} />
    </Card> : null}
    {showStatus && <Card>
      <Text>{openInquiries.length || awaitingInvitation ? 'Đang chờ chủ trọ xác nhận'
        : stays.some(row => !!row.endedAt) || ownContracts.length ? 'Bạn từng thuê phòng. Hiện không có phòng đang thuê.'
          : 'Bạn chưa có phòng đang thuê.'}</Text>
      {!!openInquiries.length && <PrimaryButton title="Theo dõi yêu cầu thuê" tone="ghost" onPress={() => router.push('/requests')} />}
    </Card>}
    {!roomCards.length && activeContracts.length > 0 && <Card>
      <Text>Bạn có hợp đồng đang hiệu lực.</Text>
      <PrimaryButton title="Xem hợp đồng của tôi" tone="ghost" onPress={() => router.push('/contracts')} />
      {features?.contractSigning && activeContracts.length === 1 &&
        <ContractSigningLink contractId={activeContracts[0].id} actorId={currentUser?.id} tenant />}
    </Card>}
    {roomCards.map(stay => {
      const contract = activeContracts.find(row => row.roomId === stay.room.id);
      return <Card key={stay.id}>
        <Text style={{ fontSize: 17, fontWeight: '800' }}>Phòng {stay.room.code} · {stay.room.property.name}</Text>
        <Text>{stay.room.property.address}</Text>
        <Text>Đang thuê · Từ {new Date(stay.startedAt).toLocaleDateString('vi-VN')}</Text>
        <PrimaryButton title="Mở phòng trọ của tôi" tone="ghost"
          onPress={() => router.push({ pathname: '/my-room/[id]', params: { id: stay.room.id } })} />
        {contract && <PrimaryButton title="Xem hợp đồng" tone="ghost"
          onPress={() => router.push({ pathname: '/contract/[id]', params: { id: contract.id } })} />}
        {contract && features?.contractSigning && <ContractSigningLink contractId={contract.id} actorId={currentUser?.id} tenant />}
      </Card>;
    })}
    {invitations.filter(row => row.status !== 'pending' || Date.parse(row.expiresAt) > now)
      .map(row => <Card key={row.id}><Text style={{ fontWeight: '700' }}>Mã mời · {row.room.property.name} · Phòng {row.room.code}</Text><Text>{invitationLabels[row.status] ?? 'Chưa rõ trạng thái'}</Text></Card>)}
  </View>;
}

function describeFailure(label: string, error: unknown) {
  return error instanceof Error ? `${label}. ${error.message}` : `${label}. Vui lòng thử lại.`;
}
