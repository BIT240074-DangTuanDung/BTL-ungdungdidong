import {
  useEffect,
  useRef,
  useState,
  type ReactNode } from 'react';
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  View,
} from 'react-native';
import { router } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Text, TextInput } from './Themed';
import { PrimaryButton } from './ui';
import { hub } from './RoomHub';
import { BackendError, requestPage } from '@/lib/backend';
import { MarketplaceRoomCard } from './MarketplaceRoomCard';
import type { Listing } from '@/lib/marketplace';
import { useRental } from '@/context/RentalContext';

type ExploreProps = {
  landlordId?: string;
  propertyId?: string;
  headerContent?: ReactNode;
  initialQuery?: string;
  initialSort?: 'newest' | 'price_asc';
  initialFiltersOpen?: boolean;
};

export default function MarketplaceExplore(props: ExploreProps) {
  const key = [props.landlordId, props.propertyId, props.initialQuery, props.initialSort, props.initialFiltersOpen].join('|');
  return <ExploreResults key={key} {...props} />;
}

function ExploreResults({ landlordId, propertyId, headerContent, initialQuery = '', initialSort = 'price_asc', initialFiltersOpen = false }: ExploreProps) {
  const currentUser = useRental().currentUser;
  const [query, setQuery] = useState(initialQuery),
    [location, setLocation] = useState(''),
    [min, setMin] = useState(''),
    [max, setMax] = useState('');
  const [minArea, setMinArea] = useState(''),
    [maxArea, setMaxArea] = useState(''),
    [minOccupants, setMinOccupants] = useState(''),
    [amenity, setAmenity] = useState('');
  const [sort, setSort] = useState<string>(initialSort),
    [filtersOpen, setFiltersOpen] = useState(initialFiltersOpen);
  const [search, setSearch] = useState(() => '&sort=' + initialSort + (initialQuery ? '&q=' + encodeURIComponent(initialQuery) : '')),
    [items, setItems] = useState<Listing[]>([]),
    [cursor, setCursor] = useState(''),
    [nextCursor, setNextCursor] = useState<string | null>(null),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(''),
    [inputError, setInputError] = useState(''),
    [loadFailed, setLoadFailed] = useState(false),
    [revision, setRevision] = useState(0);
  const loadingRef = useRef(true);
  const generation = useRef(0);
  useEffect(() => {
    let active = true;
    const version = generation.current;
    const current = () => active && version === generation.current;
    loadingRef.current = true;
    void requestPage<Listing>(
      `/v1/public/listings?cursor=${encodeURIComponent(cursor)}&limit=20${landlordId ? '&landlordId=' + landlordId : ''}${propertyId ? '&propertyId=' + encodeURIComponent(propertyId) : ''}${search}`,
    )
      .then(({ data: rows, pagination }) => {
        if (!current()) return;
        setItems((previous) => {
          const unique = new Map((cursor ? previous : []).map((row) => [row.id, row]));
          for (const row of rows) if (!unique.has(row.id)) unique.set(row.id, row);
          return [...unique.values()];
        });
        setNextCursor(pagination?.nextCursor ?? null);
      })
      .catch((e) => {
        if (current()) {
          setLoadFailed(true);
          setError(typeof BackendError === 'function' && e instanceof BackendError && e.status === 400
            ? 'Máy chủ chưa chấp nhận truy vấn này. Hãy xóa bộ lọc hoặc tải lại danh sách.'
            : e instanceof Error ? e.message : 'Không tải được tin đăng. Vui lòng thử lại.');
        }
      })
      .finally(() => {
        if (current()) {
          loadingRef.current = false;
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [cursor, search, landlordId, propertyId, revision]);
  function restart(nextSearch: string) {
    generation.current += 1;
    loadingRef.current = true;
    setLoadFailed(false);
    setLoading(true);
    setError('');
    setInputError('');
    setItems([]);
    setCursor('');
    setNextCursor(null);
    setSearch(nextSearch);
    setRevision(v => v + 1);
  }
  function apply() {
    const fromPrice = min.trim().replace(/^0+(?=\d)/, '');
    const toPrice = max.trim().replace(/^0+(?=\d)/, '');
    if (
      [fromPrice, toPrice].some(value => value && !/^\d{1,16}$/.test(value)) ||
      (fromPrice && toPrice && BigInt(fromPrice) > BigInt(toPrice))
    ) {
      setInputError('Nhập khoảng giá hợp lệ bằng số.');
      return false;
    }
    const fromArea = minArea.trim().replace(',', '.');
    const toArea = maxArea.trim().replace(',', '.');
    if (
      [fromArea, toArea].some(
        (area) => area && (!/^\d+(?:\.\d+)?$/.test(area) || !Number.isFinite(Number(area)) || Number(area) <= 0),
      ) ||
      (fromArea && toArea && Number(fromArea) > Number(toArea))
    ) {
      setInputError('Nhập khoảng diện tích hợp lệ.');
      return false;
    }
    const occupants = minOccupants.trim();
    if (occupants && (!/^\d+$/.test(occupants) || Number(occupants) < 1 || Number(occupants) > 100)) {
      setInputError('Sức chứa phải từ 1 đến 100 người.');
      return false;
    }
    restart(
      '&q=' +
        encodeURIComponent(query.trim()) +
        (location.trim() ? '&location=' + encodeURIComponent(location.trim()) : '') +
        (fromPrice ? '&minPrice=' + fromPrice : '') +
        (toPrice ? '&maxPrice=' + toPrice : '') +
        (fromArea ? '&minArea=' + encodeURIComponent(fromArea) : '') +
        (toArea ? '&maxArea=' + encodeURIComponent(toArea) : '') +
        (occupants ? '&minOccupants=' + Number(occupants) : '') +
        (amenity.trim()
          ? '&amenity=' + encodeURIComponent(amenity.trim())
          : '') +
        '&sort=' +
        sort,
    );
    return true;
  }
  function clearFilters() {
    setQuery(''); setLocation(''); setMin(''); setMax('');
    setMinArea(''); setMaxArea(''); setMinOccupants(''); setAmenity('');
    setSort('price_asc');
    restart('&sort=price_asc');
  }
  function closeFilters() {
    const applied = new URLSearchParams(search);
    setMin(applied.get('minPrice') ?? ''); setMax(applied.get('maxPrice') ?? '');
    setMinArea(applied.get('minArea') ?? ''); setMaxArea(applied.get('maxArea') ?? '');
    setMinOccupants(applied.get('minOccupants') ?? ''); setLocation(applied.get('location') ?? '');
    setAmenity(applied.get('amenity') ?? ''); setSort(applied.get('sort') ?? 'price_asc');
    setInputError(''); setFiltersOpen(false);
  }
  return (
    <FlatList
      data={items}
      keyExtractor={(item) => item.id}
      contentContainerStyle={hub.page}
      keyboardShouldPersistTaps="handled"
      refreshing={loading && !cursor}
      onRefresh={() => {
        if (loadingRef.current) return;
        restart(search);
      }}
      ListHeaderComponent={
        <View style={{ gap: 14 }}>
          {headerContent}
          <Text style={hub.title}>
            {propertyId ? 'Phòng đang cho thuê' : landlordId ? 'Tin của chủ trọ' : 'Tìm nơi ở phù hợp'}
          </Text>
          <Text style={hub.subtitle}>
            Khám phá phòng trọ từ các chủ trọ trên hệ thống.
          </Text>
          <TextInput
            accessibilityLabel="Tìm phòng theo từ khóa hoặc khu vực"
            placeholderTextColor="#161616"
            placeholder="Khu vực, tiêu đề, mô tả…"
            value={query}
            maxLength={100}
            onChangeText={setQuery}
            onSubmitEditing={() => { apply(); }}
            style={input}
          />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <PrimaryButton title="Tìm phòng" onPress={() => { apply(); }} />
            <PrimaryButton title="Bộ lọc" tone="ghost" onPress={() => { setInputError(''); setFiltersOpen(true); }} />
            <PrimaryButton title="Xóa bộ lọc" tone="ghost" onPress={clearFilters} />
          </View>
          {filtersOpen && <Modal animationType="slide" onRequestClose={closeFilters}>
            <SafeAreaView style={{ flex: 1, backgroundColor: '#F5F8FD' }}>
              <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
                <ScrollView contentContainerStyle={hub.page} keyboardShouldPersistTaps="handled">
                  <Text style={hub.title}>Bộ lọc phòng</Text>
                  <View style={{ flexDirection: 'row', gap: 10 }}>
                    <TextInput
                      accessibilityLabel="Giá thấp nhất"
                      placeholderTextColor="#161616"
                      placeholder="Giá từ (đ)"
                      keyboardType="numeric"
                      value={min}
                      onChangeText={setMin}
                      style={[input, pairedInput]}
                    />
                    <TextInput
                      accessibilityLabel="Giá cao nhất"
                      placeholderTextColor="#161616"
                      placeholder="Giá đến (đ)"
                      keyboardType="numeric"
                      value={max}
                      onChangeText={setMax}
                      style={[input, pairedInput]}
                    />
                  </View>
                    <View style={{ gap: 8 }}>
                      <View style={{ flexDirection: 'row', gap: 8 }}>
                        <TextInput
                          accessibilityLabel="Diện tích từ"
                          placeholderTextColor="#161616"
                          placeholder="Diện tích từ (m²)"
                          keyboardType="numeric"
                          value={minArea}
                          onChangeText={setMinArea}
                          style={[input, pairedInput]}
                        />
                        <TextInput
                          accessibilityLabel="Diện tích đến"
                          placeholderTextColor="#161616"
                          placeholder="Đến (m²)"
                          keyboardType="numeric"
                          value={maxArea}
                          onChangeText={setMaxArea}
                          style={[input, pairedInput]}
                        />
                      </View>
                      <TextInput
                        accessibilityLabel="Khu vực"
                        placeholder="Quận, phường hoặc địa chỉ"
                        value={location}
                        maxLength={200}
                        onChangeText={setLocation}
                        style={input}
                      />
                      <TextInput
                        accessibilityLabel="Sức chứa tối thiểu"
                        placeholderTextColor="#161616"
                        placeholder="Ít nhất bao nhiêu người?"
                        keyboardType="number-pad"
                        value={minOccupants}
                        maxLength={3}
                        onChangeText={setMinOccupants}
                        style={input}
                      />
                      <TextInput
                        accessibilityLabel="Tiện ích"
                        placeholderTextColor="#161616"
                        placeholder="Tiện ích, ví dụ WiFi"
                        value={amenity}
                        maxLength={200}
                        onChangeText={setAmenity}
                        style={input}
                      />
                      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                        {[
                          ['newest', 'Mới nhất'],
                          ['price_asc', 'Giá tăng'],
                          ['price_desc', 'Giá giảm'],
                        ].map(([key, label]) => (
                          <PrimaryButton
                            key={key}
                            tone={sort === key ? 'primary' : 'ghost'}
                            title={label}
                            onPress={() => setSort(key)}
                          />
                        ))}
                      </View>
                    </View>
                  {inputError ? <Text accessibilityRole="alert">{inputError}</Text> : null}
                  <PrimaryButton title="Áp dụng bộ lọc" onPress={() => { if (apply()) setFiltersOpen(false); }} />
                  <PrimaryButton title="Xóa bộ lọc" tone="ghost" onPress={() => { clearFilters(); setFiltersOpen(false); }} />
                  <PrimaryButton title="Đóng" tone="ghost" onPress={closeFilters} />
                </ScrollView>
              </KeyboardAvoidingView>
            </SafeAreaView>
          </Modal>}
          {!filtersOpen && inputError ? <Text accessibilityRole="alert">{inputError}</Text> : null}
          {error ? <Text accessibilityRole="alert">{error}</Text> : null}
        </View>
      }
      renderItem={({ item }) => (
        <View style={{ gap: 8 }}>
          <MarketplaceRoomCard listing={item} />
          {currentUser?.role !== 'host' && currentUser?.role !== 'admin' && (
            <PrimaryButton
              title="Gửi yêu cầu thuê phòng này"
              onPress={() => {
                router.push({
                  pathname: '/inquiry-request',
                  params: {
                    roomId: item.roomId,
                    listingId: item.id,
                    title: item.title,
                  },
                } as never);
              }}
            />
          )}
        </View>
      )}
      ListEmptyComponent={
        !loading && !error ? (
          <Text>{(landlordId || propertyId) && !search.split('&').some(part => part && !part.startsWith('sort=') && !part.endsWith('='))
            ? (propertyId ? 'Khu trọ hiện chưa có phòng cho thuê.' : 'Chủ trọ hiện chưa có phòng cho thuê.')
            : 'Chưa có tin phù hợp với tìm kiếm của bạn.'}</Text>
        ) : undefined
      }
      ListFooterComponent={
        loading ? (
          <ActivityIndicator color="#0968cf" />
        ) : loadFailed ? (
          <PrimaryButton title="Thử lại" tone="ghost" onPress={() => {
            if (loadingRef.current) return;
            loadingRef.current = true;
            setError('');
            setLoadFailed(false);
            setLoading(true);
            setRevision(v => v + 1);
          }} />
        ) : !error && nextCursor && items.length > 0 ? (
          <PrimaryButton
            title="Xem thêm"
            tone="ghost"
            onPress={() => {
              if (loadingRef.current) return;
              loadingRef.current = true;
              setLoading(true);
              setCursor(nextCursor);
            }}
          />
        ) : undefined
      }
    />
  );
}
const input = {
  borderWidth: 1,
  borderColor: '#D5E0ED',
  borderRadius: 12,
  padding: 13,
  backgroundColor: '#FFFFFF',
  color: '#17243B',
};
const pairedInput = { flex: 1, minWidth: 0 };
