import { useCallback, useEffect, useState } from 'react';
import { router, useFocusEffect } from 'expo-router';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text, TextInput } from '@/components/Themed';
import { Card, PrimaryButton } from '@/components/ui';
import { ContractSigningLink } from '@/components/ContractSigningPanel';
import { TenancySigningPanel } from '@/components/TenancySigningPanel';
import { useBackendFeatures } from '@/components/FeatureAccess';
import { ContractReview } from '@/components/RentalReviews';
import { useRental } from '@/context/RentalContext';
import { backendUrl, list } from '@/lib/backend';
import { formatVnd } from '@/lib/format';
import type { Contract, ContractActivation, ContractDetail } from '@/lib/types';

const filters = [
  ['all', 'Tất cả'],
  ['active', 'Đang hiệu lực'],
  ['ended', 'Đã kết thúc'],
  ['none', 'Chưa có hợp đồng'],
] as const;
type Status = typeof filters[number][0];
const inForce = (row: Contract | ContractDetail) => row.activation?.canInvoice ?? row.active;
const label = (row: Contract | ContractDetail) => row.activation?.message ?? (row.active ? 'Đang hiệu lực' : 'Đã kết thúc');

export default function ContractsScreen() {
  const store = useRental();
  const tenancySigning = useBackendFeatures()?.tenancySigning === true;
  const host = store.currentUser?.role === 'host';
  const renter = store.currentUser?.role === 'tenant';
  const [status, setStatus] = useState<Status>('all');
  const [search, setSearch] = useState('');
  const [expanded, setExpanded] = useState<string>();
  const [result, setResult] = useState<{ key: string; rows: ContractDetail[] } | { key: string; error: true }>();
  const [revision, setRevision] = useState(0);
  const [stays, setStays] = useState<{ key: string; rooms?: string[] }>();
  const accountId = store.currentUser?.id;
  const key = [accountId, revision].join(':');
  const current = result?.key === key ? result : undefined;
  const loading = !!backendUrl && !!accountId && !current;
  const error = current && 'error' in current ? 'Chưa tải được hợp đồng. Kiểm tra kết nối và thử lại.' : '';

  useFocusEffect(useCallback(() => {
    if (!backendUrl || !accountId) return;
    let active = true;
    setResult(undefined);
    void list<ContractDetail>('/contracts?details=1').then(rows => {
      if (active) setResult({ key, rows });
    }).catch(() => {
      if (active) setResult({ key, error: true });
    });
    return () => { active = false; };
  }, [accountId, key]));
  useFocusEffect(useCallback(() => {
    if (!tenancySigning || !renter || !accountId) return;
    let active = true;
    void list<{ startedAt: string; endedAt: string | null; room: { id: string } }>('/v1/tenancies/me')
      .then(rows => { if (active) setStays({ key, rooms: [...new Set(rows.filter(r => !r.endedAt).map(r => r.room.id))] }); })
      .catch(() => { if (active) setStays({ key }); });
    return () => { active = false; };
  }, [accountId, key, renter, tenancySigning]));
  const currentStays = stays?.key === key ? stays : undefined;

  const data = backendUrl ? current && 'rows' in current ? current.rows : [] : store.contracts;
  if (!host && !renter) return <Text style={styles.page}>Đăng nhập bằng tài khoản chủ trọ hoặc người thuê để xem hợp đồng.</Text>;
  const tenantId = store.currentUser?.tenantId ?? store.currentTenantId;
  const matchesStatus = (row: Contract | ContractDetail) => status === 'all' || status === 'none' ||
    (status === 'active' ? inForce(row) : !row.active || row.activation?.code === 'ENDED');
  const own = renter ? data.filter(item => item.tenantId === tenantId && matchesStatus(item)) : [];
  const byRoom = new Map<string, (typeof data)[number][]>();
  for (const row of data) {
    const group = byRoom.get(row.roomId);
    if (group) group.push(row);
    else byRoom.set(row.roomId, [row]);
  }
  const query = search.trim().toLocaleLowerCase('vi-VN');
  const tenantName = (row: (typeof data)[number]) => 'tenant' in row ? row.tenant.fullName : store.tenantById(row.tenantId)?.fullName;
  const visibleRooms = host ? store.properties.flatMap(property => {
    const rooms = store.rooms.flatMap(room => {
      if (room.propertyId !== property.id) return [];
      const records = byRoom.get(room.id) ?? [];
      const latest = records.find(row => row.active) ?? records[0];
      if ((status === 'active' || status === 'ended') && !records.some(matchesStatus) ||
          status === 'none' && (loading || !!error || records.length > 0)) return [];
      if (query && ![property.name, room.code, 'phòng ' + room.code, ...records.map(tenantName)]
          .some(value => value?.toLocaleLowerCase('vi-VN').includes(query))) return [];
      return [{ room, records, latest }];
    });
    return rooms.length ? [{ property, rooms }] : [];
  }) : [];
  const openContract = (id: string) => router.navigate({ pathname: '/contract/[id]', params: { id } });
  function updateActivation(id: string, activation: ContractActivation) {
    setResult(previous => previous && 'rows' in previous && previous.key === key
      ? { ...previous, rows: previous.rows.map(row => row.id === id ? { ...row, activation } : row) } : previous);
  }

  return <ScrollView contentContainerStyle={styles.page}>
    <Text style={styles.title}>{host ? 'Hợp đồng theo khu trọ' : 'Hợp đồng của tôi'}</Text>
    {host && <TextInput value={search} onChangeText={setSearch} style={styles.search}
      accessibilityLabel="Tìm phòng, khu trọ hoặc người thuê" placeholder="Tìm phòng, khu trọ hoặc người thuê" />}
    <View style={styles.filters}>
      {filters.filter(([key]) => host || key !== 'none').map(([key, label]) => <Pressable key={key} accessibilityRole="button" accessibilityState={{ selected: status === key }}
        style={[styles.filter, status === key && styles.selected]} onPress={() => setStatus(key)}>
        <Text style={{ color: status === key ? '#fff' : '#0752B5', fontWeight: '700' }}>{label}</Text>
      </Pressable>)}
    </View>
    {loading ? <ActivityIndicator color="#0866D9" accessibilityLabel="Đang tải hợp đồng" /> : null}
    {error ? <Card><Text accessibilityRole="alert">{error}</Text><PrimaryButton title="Thử lại" tone="ghost" onPress={() => setRevision(value => value + 1)} /></Card> : null}
    {host && visibleRooms.map(({ property, rooms }) => <View key={property.id} style={styles.group}>
      <Text accessibilityRole="header" style={styles.name}>{property.name}</Text>
      {rooms.map(({ room, records, latest }) => {
        const open = expanded === room.id;
        return <Card key={room.id}>
          <Pressable accessibilityRole="button" accessibilityLabel={'Hợp đồng phòng ' + room.code} accessibilityState={{ expanded: open }}
            onPress={() => setExpanded(open ? undefined : room.id)} style={styles.roomLine}>
            <Text style={styles.name}>Phòng {room.code}</Text>
            <Text>{latest?.active ? (tenantName(latest) ?? 'Người thuê chưa cập nhật') + ' · ' + label(latest)
              : loading || error ? 'Chưa đối chiếu hợp đồng' : room.status === 'occupied' ? 'Có người ở · Chưa có hồ sơ thanh toán'
              : latest ? 'Hợp đồng gần nhất đã kết thúc' : 'Chưa có hợp đồng'}</Text>
          </Pressable>
          {open && <>
            {tenancySigning && (room.status === 'occupied' || room.currentOccupantsCount > 0 || !!latest?.active)
              ? <TenancySigningPanel roomId={room.id} host onActivation={updateActivation} />
              : !latest?.active && room.status === 'occupied' && backendUrl && <RoomSigningUnavailable roomId={room.id} />}
            <PrimaryButton title="Xem chi tiết phòng" tone="ghost" onPress={() => router.navigate({ pathname: '/room/[id]', params: { id: room.id } })} />
            {records.filter(matchesStatus).map(row => <View key={row.id} style={styles.roomLine}>
              <Text>{tenantName(row) ?? 'Người thuê'} · {label(row)}</Text>
              <PrimaryButton title="Xem chi tiết hợp đồng" tone="ghost" onPress={() => openContract(row.id)} />
              <ContractSigningLink contractId={row.id} actorId={accountId} interactive={row.active && !tenancySigning} />
            </View>)}
          </>}
        </Card>;
      })}
    </View>)}
    {renter && tenancySigning && status !== 'ended' && <>
      {!currentStays && <Text>Đang tải phòng đang thuê…</Text>}
      {currentStays && !currentStays.rooms && <Card><Text>Chưa tải được phòng đang thuê.</Text>
        <PrimaryButton title="Thử lại" tone="ghost" onPress={() => setRevision(value => value + 1)} /></Card>}
      {currentStays?.rooms?.map(roomId => <TenancySigningPanel key={roomId} roomId={roomId} onActivation={updateActivation} />)}
    </>}
    {!loading && !error && !(host ? visibleRooms.length : own.length || (status !== 'ended' && currentStays?.rooms?.length)) && <Card><Text>{host ? 'Không có phòng phù hợp với bộ lọc.' : 'Chưa có hợp đồng trong nhóm này.'}</Text></Card>}
    {own.map(contract => {
      const detail = 'room' in contract ? contract : undefined;
      const code = detail?.room.code ?? store.roomById(contract.roomId)?.code ?? '—';
      return <Card key={contract.id}>
        <Text style={styles.name}>Phòng {code}{detail ? ' · ' + detail.room.property.name : ''}</Text>
        <Text>Tiền thuê: {formatVnd(Number(contract.monthlyRent))}/tháng</Text>
        <Text style={{ color: inForce(contract) ? '#16804A' : '#687385', fontWeight: '700' }}>
          {label(contract)}
        </Text>
        {detail ? <Text>{detail.currentVersion
          ? `Bản ${detail.currentVersion.number} · ${detail.currentVersion.receivedAt ? 'Đã xác nhận đã nhận' : 'Chờ xác nhận đã nhận'}`
          : detail.acknowledgedAt ? 'Người thuê đã xác nhận nhận hợp đồng' : 'Chưa xác nhận nhận hợp đồng'}</Text> : null}
        <PrimaryButton title="Xem chi tiết hợp đồng" tone="ghost" onPress={() => openContract(contract.id)} />
        {detail && <ContractSigningLink contractId={contract.id} actorId={accountId} tenant interactive={contract.active && !tenancySigning} />}
        {backendUrl && !contract.active && contract.endDate && <ContractReview key={contract.id} contractId={contract.id} />}
      </Card>;
    })}
  </ScrollView>;
}

function RoomSigningUnavailable({ roomId }: { roomId: string }) {
  const [names, setNames] = useState<string[]>();
  const [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    void list<{ tenant: { fullName: string } }>('/v1/tenancies/rooms/' + encodeURIComponent(roomId) + '/residents')
      .then(rows => { if (active) setNames(rows.map(row => row.tenant.fullName)); })
      .catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [roomId]);
  return <>
    <Text>{error ? 'Chưa tải được danh sách người đang ở.' : !names ? 'Đang tải người đang ở…'
      : names.length ? 'Đang ở · ' + names.join(', ') : 'Chưa có hồ sơ lưu trú đang mở.'}</Text>
    <Text>Hiện chưa thể xác nhận ký cho phòng này vì chưa có hồ sơ xác định hai bên ký.</Text>
  </>;
}

const styles = StyleSheet.create({
  page: { padding: 18, gap: 12, width: '100%', maxWidth: 700, alignSelf: 'center' },
  title: { fontSize: 24, fontWeight: '800' },
  name: { fontSize: 18, fontWeight: '700' },
  group: { gap: 10 },
  roomLine: { gap: 5, paddingVertical: 4 },
  search: { minHeight: 44, borderRadius: 12, borderWidth: 1, borderColor: '#BCCDE0', paddingHorizontal: 12 },
  filters: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  filter: { backgroundColor: '#EAF3FF', borderRadius: 10, minHeight: 40, justifyContent: 'center', paddingHorizontal: 10 },
  selected: { backgroundColor: '#0866D9' },
});
