import {
  useEffect,
  useState,
  type ReactNode } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  Pressable,
  View,
} from 'react-native';
import { router } from 'expo-router';
import { Text, TextInput } from './Themed';
import { Card, PrimaryButton } from './ui';
import { hub } from './RoomHub';
import { request, roomImageSource } from '@/lib/backend';
import { formatVnd } from '@/lib/format';
import { RoomIllustration } from './RoomIllustration';
import type { Listing } from '@/lib/marketplace';
import { useRental } from '@/context/RentalContext';

export default function MarketplaceExplore({
  landlordId,
  headerContent,
}: {
  landlordId?: string;
  headerContent?: ReactNode;
}) {
  const currentUser = useRental().currentUser;
  const [query, setQuery] = useState(''),
    [min, setMin] = useState(''),
    [max, setMax] = useState('');
  const [minArea, setMinArea] = useState(''),
    [maxArea, setMaxArea] = useState(''),
    [amenity, setAmenity] = useState('');
  const [sort, setSort] = useState('price_asc'),
    [filtersOpen, setFiltersOpen] = useState(false);
  const [search, setSearch] = useState('&sort=price_asc'),
    [items, setItems] = useState<Listing[]>([]),
    [page, setPage] = useState(1),
    [hasMore, setHasMore] = useState(true),
    [loading, setLoading] = useState(true),
    [error, setError] = useState(''),
    [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    void request<Listing[]>(
      `/v1/public/listings?page=${page}&limit=20${landlordId ? '&landlordId=' + landlordId : ''}${search}`,
    )
      .then((rows) => {
        if (!active) return;
        setItems((previous) =>
          page === 1
            ? rows
            : [
                ...previous,
                ...rows.filter(
                  (row) => !previous.some((item) => item.id === row.id),
                ),
              ],
        );
        setHasMore(rows.length === 20);
      })
      .catch((e) => {
        if (active) setError(e.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [page, search, landlordId, revision]);
  function apply() {
    if (
      (min && !/^\d+$/.test(min)) ||
      (max && !/^\d+$/.test(max)) ||
      (min && max && Number(min) > Number(max))
    ) {
      setError('Nhập khoảng giá hợp lệ bằng số.');
      return;
    }
    if (
      [minArea, maxArea].some(
        (area) => area && (!Number.isFinite(Number(area)) || Number(area) <= 0),
      ) ||
      (minArea && maxArea && Number(minArea) > Number(maxArea))
    ) {
      setError('Nhập khoảng diện tích hợp lệ.');
      return;
    }
    setLoading(true);
    setError('');
    setPage(1);
    setItems([]);
    setSearch(
      '&q=' +
        encodeURIComponent(query.trim()) +
        (min ? '&minPrice=' + min : '') +
        (max ? '&maxPrice=' + max : '') +
        (minArea ? '&minArea=' + encodeURIComponent(minArea) : '') +
        (maxArea ? '&maxArea=' + encodeURIComponent(maxArea) : '') +
        (amenity.trim()
          ? '&amenity=' + encodeURIComponent(amenity.trim())
          : '') +
        '&sort=' +
        sort,
    );
    setRevision((v) => v + 1);
  }
  return (
    <FlatList
      data={items}
      keyExtractor={(item) => item.id}
      contentContainerStyle={hub.page}
      keyboardShouldPersistTaps="handled"
      refreshing={loading && page === 1}
      onRefresh={() => {
        setLoading(true);
        setError('');
        setPage(1);
        setRevision((v) => v + 1);
      }}
      ListHeaderComponent={
        <View style={{ gap: 14 }}>
          {headerContent}
          <Text style={hub.title}>
            {landlordId ? 'Tin của chủ trọ' : 'Tìm nơi ở phù hợp'}
          </Text>
          <Text style={hub.subtitle}>
            Khám phá phòng trọ từ các chủ trọ trên hệ thống.
          </Text>
          <TextInput
            accessibilityLabel="Tìm phòng theo từ khóa hoặc khu vực"
            placeholderTextColor="#161616"
            placeholder="Khu vực, tiêu đề, mô tả…"
            value={query}
            onChangeText={setQuery}
            onSubmitEditing={apply}
            style={input}
          />
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <TextInput
              accessibilityLabel="Giá thấp nhất"
              placeholderTextColor="#161616"
              placeholder="Giá từ (đ)"
              keyboardType="numeric"
              value={min}
              onChangeText={setMin}
              style={[input, { flex: 1 }]}
            />
            <TextInput
              accessibilityLabel="Giá cao nhất"
              placeholderTextColor="#161616"
              placeholder="Giá đến (đ)"
              keyboardType="numeric"
              value={max}
              onChangeText={setMax}
              style={[input, { flex: 1 }]}
            />
          </View>
          <PrimaryButton
            title={
              filtersOpen ? 'Thu gọn bộ lọc' : 'Diện tích, tiện ích và sắp xếp'
            }
            tone="ghost"
            onPress={() => setFiltersOpen((value) => !value)}
          />
          {filtersOpen && (
            <View style={{ gap: 8 }}>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <TextInput
                  accessibilityLabel="Diện tích từ"
                  placeholderTextColor="#161616"
                  placeholder="Diện tích từ (m²)"
                  keyboardType="numeric"
                  value={minArea}
                  onChangeText={setMinArea}
                  style={[input, { flex: 1 }]}
                />
                <TextInput
                  accessibilityLabel="Diện tích đến"
                  placeholderTextColor="#161616"
                  placeholder="Đến (m²)"
                  keyboardType="numeric"
                  value={maxArea}
                  onChangeText={setMaxArea}
                  style={[input, { flex: 1 }]}
                />
              </View>
              <TextInput
                accessibilityLabel="Tiện ích"
                placeholderTextColor="#161616"
                placeholder="Tiện ích, ví dụ WiFi"
                value={amenity}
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
          )}
          <PrimaryButton title="Tìm phòng" onPress={apply} />
          {error ? <Text accessibilityRole="alert">{error}</Text> : null}
        </View>
      }
      renderItem={({ item }) => (
        <View style={{ gap: 8 }}>
          <Pressable
            onPress={() =>
              router.push({
                pathname: '/listing/[id]',
                params: { id: item.id },
              } as never)
            }
            accessibilityRole="button"
          >
            <Card>
              {item.images[0] ? (
                <Image
                  source={roomImageSource(item.images[0])}
                  style={{ width: '100%', height: 190, borderRadius: 12 }}
                />
              ) : <RoomIllustration type={item.room?.type} />}
              <Text style={hub.section}>{item.title}</Text>
              <Text style={hub.subtitle}>{item.address}</Text>
              <Text style={hub.price}>
                {formatVnd(Number(item.price))}/tháng · {item.area} m²
              </Text>
              <Text>{item.amenities.join(' · ')}</Text>
              <Text>{item.room?.property.owner.landlordProfile.displayName}</Text>
            </Card>
          </Pressable>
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
        !loading ? (
          <Text>Chưa có tin phù hợp với tìm kiếm của bạn.</Text>
        ) : undefined
      }
      ListFooterComponent={
        loading ? (
          <ActivityIndicator color="#0968cf" />
        ) : hasMore && items.length > 0 ? (
          <PrimaryButton
            title="Xem thêm"
            tone="ghost"
            onPress={() => {
              setLoading(true);
              setPage((p) => p + 1);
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
