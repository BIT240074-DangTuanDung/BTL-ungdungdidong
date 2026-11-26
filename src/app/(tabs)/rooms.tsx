import {
  router,
  useLocalSearchParams } from 'expo-router';
import { useMemo } from 'react';
import { Pressable,
  ScrollView,
  StyleSheet,
} from 'react-native';

import { Text, View, useThemeColor } from '@/components/Themed';
import { Card, PrimaryButton, StatusBadge } from '@/components/ui';
import { useRental } from '@/context/RentalContext';
import { formatVnd } from '@/lib/format';
import type { RoomStatus } from '@/lib/types';
import { PendingInvitationApprovals } from '@/components/PendingInvitationApprovals';
import { DepartureRequestsInbox } from '@/components/DepartureRequestsInbox';

const FILTERS: { id: 'all' | RoomStatus; label: string }[] = [
  { id: 'all', label: 'Tất cả' },
  { id: 'vacant', label: 'Trống' },
  { id: 'occupied', label: 'Đang thuê' },
  { id: 'reserved', label: 'Giữ chỗ' },
  { id: 'maintenance', label: 'Sửa chữa' },
];

export default function RoomsScreen() {
  const { filter: requestedFilter, propertyId, mode, kind } = useLocalSearchParams<{
    filter?: string; propertyId?: string; mode?: string; kind?: string;
  }>();
  const store = useRental();
  const filter = FILTERS.find(item => item.id === requestedFilter)?.id ?? 'all';
  const typeFilter = kind === 'standard' || kind === 'premium' ? kind : 'all';

  const muted = useThemeColor({}, 'muted');
  const tint = useThemeColor({}, 'tint');
  const border = useThemeColor({}, 'border');
  const accent = useThemeColor({}, 'accent');
  const chip = useThemeColor({}, 'chip');

  const rooms = useMemo(
    () => {
      const propertyNames = new Map(store.properties.map(property => [property.id, property.name]));
      return store.rooms.filter((room) => {
        const matchStatus = filter === 'all' ? true : room.status === filter;
        const matchType = typeFilter === 'all' ? true : room.type === typeFilter;
        return matchStatus && matchType && (!propertyId || room.propertyId === propertyId);
      }).sort((a, b) => (propertyNames.get(a.propertyId) ?? '').localeCompare(propertyNames.get(b.propertyId) ?? '', 'vi')
        || a.code.localeCompare(b.code, 'vi', { numeric: true, sensitivity: 'base' }));
    },
    [filter, typeFilter, propertyId, store.rooms, store.properties]
  );

  if (store.userRole !== 'host') return <Text style={{padding:24}}>Chỉ chủ trọ được truy cập mục này.</Text>;

  const scopedRooms = propertyId ? store.rooms.filter(room => room.propertyId === propertyId) : store.rooms;
  const occupied = scopedRooms.filter(room => room.status === 'occupied').length;

  return (
    <ScrollView contentContainerStyle={styles.container}>
      <Text style={{ fontSize: 28, fontWeight: '800' }}>{mode === 'occupancy' ? 'Thống kê tình trạng phòng' : 'Quản lý phòng trọ'}</Text>
      {mode === 'occupancy' ? <Card>
        <Text>{scopedRooms.length ? Math.round(100 * occupied / scopedRooms.length) : 0}% lấp đầy · {occupied}/{scopedRooms.length} phòng đang thuê</Text>
        {FILTERS.filter(item => item.id !== 'all').map(item => <Text key={item.id}>
          {item.label} · {scopedRooms.filter(room => room.status === item.id).length} phòng
        </Text>)}
      </Card> : null}
      {propertyId ? <PrimaryButton title={`${store.properties.find(p => p.id === propertyId)?.name ?? 'Khu trọ đã chọn'} · Xem tất cả khu`} tone="ghost" onPress={() => router.setParams({ propertyId: '' })}/> : null}
      {store.userRole === 'host' && (
        <PrimaryButton title="Thêm phòng mới" onPress={() => router.push('/room/new')} />
      )}
      {store.userRole === 'host' && <PendingInvitationApprovals />}
      {store.userRole === 'host' && <DepartureRequestsInbox />}

      <Text style={styles.sectionTitle}>Loại phòng</Text>
      <View style={styles.typeFilters}>
        {(['all', 'standard', 'premium'] as const).map((t) => (
          <Pressable
            key={t}
            onPress={() => router.setParams({ kind: t })}
            style={[
              styles.typeChip,
              {
                borderColor: border,
                backgroundColor: typeFilter === t ? tint : chip,
              },
            ]}>
            <Text style={{ color: typeFilter === t ? '#fff' : undefined, fontWeight: '700' }}>
              {t === 'all' ? 'Tất cả' : t === 'standard' ? 'Thường' : 'Cao cấp ✨'}
            </Text>
          </Pressable>
        ))}
      </View>

      <Text style={styles.sectionTitle}>Trạng thái</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filters}>
        {FILTERS.map((item) => {
          const active = item.id === filter;
          return (
            <Pressable
              key={item.id}
              onPress={() => router.setParams({ filter: item.id })}
              style={[
                styles.chip,
                { borderColor: border, backgroundColor: active ? tint : chip },
              ]}>
              <Text style={{ color: active ? '#fff' : undefined, fontWeight: '700' }}>{item.label}</Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {!rooms.length ? <Text style={{ color: muted }} accessibilityRole={store.dataError ? 'alert' : undefined}>{store.dataLoading
        ? 'Đang tải danh sách phòng…' : store.dataError || 'Chưa có phòng phù hợp.'}</Text> : null}
      {!!store.dataError && <PrimaryButton title="Thử lại" tone="ghost" disabled={store.dataLoading}
        onPress={() => void store.refresh().catch(() => {})} />}
      {rooms.map((room) => {
        const contract = store.activeContractForRoom(room.id);
        const tenant = contract ? store.tenantById(contract.tenantId) : undefined;
        const showTenant = store.userRole === 'host';

        return (
          <Pressable key={room.id} onPress={() => router.navigate({ pathname: '/room/[id]', params: { id: room.id } })}>
            <Card style={{ borderLeftWidth: 4, borderLeftColor: room.type === 'premium' ? accent : tint }}>
              <View style={styles.head}>
                <View style={{ backgroundColor: 'transparent' }}>
                  <Text style={styles.code}>{room.code}</Text>
                  <Text style={{ color: tint, fontSize: 12, fontWeight: '600' }}>
                    {room.type === 'premium' ? 'Cao cấp' : 'Thường'}
                  </Text>
                </View>
                <StatusBadge kind="room" status={room.status} />
              </View>
              <Text style={{ color: muted }}>
                Tầng {room.floor} · {room.area} m²
              </Text>
              <Text style={[styles.price, { color: tint }]}>{formatVnd(room.price)}/tháng</Text>
              {showTenant && tenant ? (
                <Text>Khách: {tenant.fullName}</Text>
              ) : (
                <Text style={{ color: muted }}>
                  {room.status === 'occupied' ? 'Đã có người ở' : 'Chưa có khách'}
                </Text>
              )}
            </Card>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    padding: 16,
    gap: 12,
    paddingBottom: 40,
  },
  sectionTitle: {
    fontSize: 14,
    fontWeight: '700',
    marginTop: 8,
    textTransform: 'uppercase',
    opacity: 0.6,
  },
  typeFilters: {
    flexDirection: 'row',
    gap: 8,
  },
  typeChip: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    alignItems: 'center',
  },
  filters: {
    gap: 8,
    paddingVertical: 4,
  },
  chip: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  head: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: 'transparent',
  },
  code: {
    fontSize: 18,
    fontWeight: '800',
  },
  price: {
    fontSize: 16,
    fontWeight: '700',
  },
});
