import {
  router } from 'expo-router';
import { useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, View,
  StyleSheet,
} from 'react-native';

import { Text, TextInput, useThemeColor } from '@/components/Themed';
import { Card, PrimaryButton } from '@/components/ui';
import { useRental } from '@/context/RentalContext';
import { TenantStaySummary, tenantOverviews } from '@/components/TenantStaySummary';

const filters = { all: 'Tất cả', staying: 'Đang ở', ended: 'Đã rời phòng', unassigned: 'Chưa gắn phòng' } as const;
type Filter = keyof typeof filters;
const searchKey = (value: string) => value.toLocaleLowerCase('vi').normalize('NFD').replace(/\p{Diacritic}/gu, '').replace(/đ/g, 'd');

export default function TenantsScreen() {
  const store = useRental();
  const muted = useThemeColor({}, 'muted');
  const border = useThemeColor({}, 'border');
  const color = useThemeColor({}, 'text');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState('');
  const { rooms, properties, contracts, invoices, tenants } = store;
  const overview = useMemo(() => tenantOverviews({ rooms, properties, contracts, invoices }), [rooms, properties, contracts, invoices]);
  const rows = useMemo(() => {
    const term = searchKey(query.trim());
    return tenants.map(tenant => ({ tenant, ...overview(tenant) }))
      .filter(({ tenant, state, roomCode, propertyName }) => (filter === 'all' || filter === state)
        && searchKey([tenant.fullName, tenant.phone, roomCode, propertyName].join(' ')).includes(term))
      .sort((a, b) => a.tenant.fullName.localeCompare(b.tenant.fullName, 'vi'));
  }, [tenants, overview, filter, query]);

  if (store.userRole !== 'host') return <Text style={{padding:24}}>Chỉ chủ trọ được truy cập mục này.</Text>;

  const load = async () => {
    if (refreshing) return;
    setRefreshing(true); setError('');
    try { await store.refresh(); }
    catch { setError('Chưa tải được danh sách người thuê.'); }
    finally { setRefreshing(false); }
  };
  const loadError = error || store.dataError;

  return <FlatList data={rows} keyExtractor={row => row.tenant.id} contentContainerStyle={styles.container}
    refreshing={refreshing || !!store.dataLoading} onRefresh={() => void load()} keyboardShouldPersistTaps="handled"
    ListHeaderComponent={<View style={{ gap: 12 }}>
      <PrimaryButton title="Thêm khách thuê" onPress={() => router.navigate('/tenant/new')} />
      <TextInput accessibilityLabel="Tìm người thuê" placeholder="Tìm tên, số điện thoại, khu hoặc phòng" placeholderTextColor={muted}
        value={query} onChangeText={setQuery} style={{ color, borderColor: border, borderWidth: 1, borderRadius: 10, padding: 12 }} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {(Object.keys(filters) as Filter[]).map(key => <PrimaryButton key={key} title={filters[key]}
          tone={filter === key ? 'primary' : 'ghost'} onPress={() => setFilter(key)} />)}
      </View>
      {loadError ? <><Text accessibilityRole="alert">{loadError}</Text><PrimaryButton title="Thử lại" tone="ghost" onPress={() => void load()} /></> : null}
    </View>}
    ListEmptyComponent={refreshing || store.dataLoading ? <ActivityIndicator accessibilityLabel="Đang tải danh sách người thuê" />
      : !loadError ? <Text>{store.tenants.length ? 'Không có người thuê phù hợp.' : 'Bạn chưa có người thuê.'}</Text> : undefined}
    renderItem={({ item }) => <Pressable accessibilityRole="button" accessibilityLabel={`Xem người thuê ${item.tenant.fullName}`}
      onPress={() => router.navigate({ pathname: '/tenant/[id]', params: { id: item.tenant.id } })}>
      <Card>
        <Text style={styles.name}>{item.tenant.fullName}</Text>
        {item.tenant.phone ? <Text>{item.tenant.phone}</Text> : null}
        <TenantStaySummary overview={item} />
      </Card>
    </Pressable>} />;
}

const styles = StyleSheet.create({
  container: {
    padding: 16,
    gap: 12,
    paddingBottom: 40,
  },
  name: {
    fontSize: 18,
    fontWeight: '800',
  },
});
