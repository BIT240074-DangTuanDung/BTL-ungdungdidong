import { actionAlert } from '@/lib/action-feedback';
import { useBackendFeatures } from '@/components/FeatureAccess';
import { router, type Href } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useMemo,
  useState,
  type ComponentProps } from 'react';
import { Image,
  Pressable,
  ScrollView,
  StyleSheet,
  View as PlainView,
} from 'react-native';

import { Text, View } from '@/components/Themed';
import { useRental } from '@/context/RentalContext';
import { currentFinanceMonth, useFinanceReport, type FinanceSummary } from '@/hooks/useFinanceReport';
import { backendUrl } from '@/lib/backend';
import { marketplaceEnabled } from '@/lib/marketplace';
import { demoRoomPhotos, getRoomPhoto } from '@/lib/room-photos';
import { formatPeriod, formatVnd } from '@/lib/format';
import type { Room } from '@/lib/types';

const BLUE = '#0870D8';
const INK = '#17243B';
const MUTED = '#7C8799';

type Action = { label: string; icon: string; route: Href; tint: string };
const SYMBOLS: Record<string, ComponentProps<typeof SymbolView>['name']> = {
  home: { ios: 'house.fill', android: 'home', web: 'home' },
  map: { ios: 'map.fill', android: 'map', web: 'map' },
  heart: { ios: 'heart.fill', android: 'favorite', web: 'favorite' },
  calendar: { ios: 'calendar', android: 'calendar_month', web: 'calendar_month' },
  room: { ios: 'door.left.hand.closed', android: 'door_front', web: 'door_front' },
  people: { ios: 'person.2.fill', android: 'group', web: 'group' },
  contract: { ios: 'doc.text', android: 'description', web: 'description' },
  invoice: { ios: 'doc.text.fill', android: 'receipt_long', web: 'receipt_long' },
  energy: { ios: 'bolt.fill', android: 'bolt', web: 'bolt' },
  repair: { ios: 'wrench.and.screwdriver.fill', android: 'build', web: 'build' },
  chart: { ios: 'chart.bar.fill', android: 'bar_chart', web: 'bar_chart' },
  settings: { ios: 'gearshape.fill', android: 'settings', web: 'settings' },
};

function QuickAction({ action, compact = false }: { action: Action; compact?: boolean }) {
  return (
    <Pressable accessibilityRole="button" onPress={() => action.route === '/tenants' ? router.push(action.route) : router.navigate(action.route)} style={[styles.quickAction, compact && styles.managementAction]}>
      <View style={[styles.quickIcon, { backgroundColor: action.tint }]}>
        <SymbolView name={SYMBOLS[action.icon]} tintColor={BLUE} size={22} />
      </View>
      <Text style={styles.quickLabel}>{action.label}</Text>
    </Pressable>
  );
}

function FeaturedRoom({ room }: { room: Room }) {
  const store = useRental();
  const property = store.properties.find((item) => item.id === room.propertyId);
  const saved = store.currentUser?.favorites?.includes(room.id) ?? false;
  const photo = getRoomPhoto(room);

  return (
    <View style={styles.roomCard}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Xem chi tiết phòng ${room.code}`}
        onPress={() => router.navigate({ pathname: '/room/[id]', params: { id: room.id } })}>
        {photo ? (
          <View style={styles.roomPhotoWrap}>
            <Image source={photo.source} style={styles.roomPhoto} resizeMode="cover" />
            {photo.isIllustration && <View style={styles.illustrationBadge}><Text style={styles.illustrationBadgeText}>Ảnh minh họa</Text></View>}
          </View>
        ) : (
          <View style={styles.roomPhotoPlaceholder}>
        <SymbolView name={{ ios: 'bed.double', android: 'bed', web: 'bed' }} tintColor="#78A9D7" size={42} />
            <Text style={styles.placeholderText}>Ảnh phòng chưa được thêm</Text>
          </View>
        )}
        <View style={styles.roomDetails}>
          <View style={styles.roomTitleLine}>
            <Text numberOfLines={1} style={styles.roomTitle}>Phòng trọ {room.code}</Text>
            <Text style={styles.roomTag}>Mới</Text>
          </View>
          <Text numberOfLines={1} style={styles.roomAddress}>⌖  {property?.address ?? 'Địa chỉ đang cập nhật'}</Text>
          <View style={styles.roomMeta}>
            <Text style={styles.metaText}>▱ {room.area} m²</Text>
            <Text style={styles.metaText}>♙ {room.maxOccupants} người</Text>
            <Text style={styles.metaText}>⌂ {room.floor} tầng</Text>
          </View>
          <Text style={styles.roomPrice}>{formatVnd(room.price)}<Text style={styles.perMonth}>/tháng</Text></Text>
        </View>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={saved ? 'Bỏ lưu phòng' : 'Lưu phòng'}
        onPress={() => store.currentUser ? void store.toggleFavorite(room.id).catch(error => actionAlert('Chưa lưu được', error instanceof Error ? error.message : 'Vui lòng thử lại.')) : router.push('/auth/login')}
        style={styles.favoriteButton}>
        <SymbolView name={{ ios: saved ? 'heart.fill' : 'heart', android: saved ? 'favorite' : 'favorite_border', web: saved ? 'favorite' : 'favorite_border' }} tintColor={saved ? '#F04466' : '#4A5A70'} size={21} />
      </Pressable>
    </View>
  );
}

function TenantHome() {
  const store = useRental();
  const [cheapOnly, setCheapOnly] = useState(false);
  const availableRooms = useMemo(
    () => store.rooms.filter((room) => room.listed && room.status === 'vacant' && (!cheapOnly || room.price < 3_000_000)),
    [store.rooms, cheapOnly]
  );
  const name = store.currentUser?.fullName?.split(' ')[0] ?? 'bạn';
  const actions: Action[] = [
    { label: 'Phòng trọ', icon: 'home', route: '/explore', tint: '#EAF3FF' },
    { label: 'Khu vực', icon: 'map', route: '/explore', tint: '#EEF6FF' },
    { label: 'Yêu thích', icon: 'heart', route: '/favorites', tint: '#FFF0F3' },
    { label: 'Lịch xem', icon: 'calendar', route: '/viewings', tint: '#EEF7FF' },
  ];

  return (
    <ScrollView contentContainerStyle={styles.page} showsVerticalScrollIndicator={false}>
      <View style={styles.topBar}>
        <View style={styles.greetingGroup}>
          <View style={styles.avatar}><Text style={styles.avatarText}>{name.slice(0, 1).toUpperCase()}</Text></View>
          <View style={styles.greetingCopy}>
            <Text style={styles.eyebrow}>TÌM NƠI Ở PHÙ HỢP</Text>
            <Text style={styles.greeting}>Xin chào, {name} <Text style={styles.wave}>☀</Text></Text>
          </View>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel="Thông báo" onPress={() => router.push('/notifications')} style={styles.iconButton}>
          <SymbolView name={{ ios: 'bell', android: 'notifications', web: 'notifications' }} tintColor={INK} size={22} />
          <View style={styles.notificationDot} />
        </Pressable>
      </View>

      <Pressable accessibilityRole="search" onPress={() => router.push('/explore')} style={styles.searchBox}>
        <SymbolView name={{ ios: 'magnifyingglass', android: 'search', web: 'search' }} tintColor="#8895A8" size={20} />
        <Text style={styles.searchHint}>Tìm phòng trọ, khu vực...</Text>
        <View style={styles.filterIcon}><SymbolView name={{ ios: 'slider.horizontal.3', android: 'tune', web: 'tune' }} tintColor={BLUE} size={19} /></View>
      </Pressable>

      <View style={styles.actionGrid}>{actions.map((action) => <QuickAction key={action.label} action={action} />)}</View>

      <Pressable accessibilityRole="button" onPress={() => router.push('/explore')} style={styles.promoCard}>
        <View style={styles.promoCopy}>
          <Text style={styles.promoTitle}>Thuê trọ an toàn,{ '\n' }nhanh chóng</Text>
          <Text style={styles.promoLine}>✓  Nhiều phòng trọ đáng tin cậy</Text>
          <Text style={styles.promoLine}>✓  Chi phí rõ ràng</Text>
          <Text style={styles.promoLine}>✓  Đặt lịch xem linh hoạt</Text>
        </View>
        <View style={styles.promoArt}>
          <Image source={demoRoomPhotos.premium} style={styles.promoPhoto} resizeMode="cover" />
          <View style={styles.promoPhotoBadge}><Text style={styles.promoPhotoBadgeText}>Ảnh minh họa</Text></View>
        </View>
      </Pressable>

      <View style={styles.sectionHeader}>
        <View><Text style={styles.sectionTitle}>Phòng trọ nổi bật</Text><Text style={styles.sectionSub}>Lựa chọn phù hợp gần bạn</Text></View>
        <Pressable accessibilityRole="button" onPress={() => router.push('/explore')}><Text style={styles.seeAll}>Xem thêm ›</Text></Pressable>
      </View>

      <View style={styles.filterRow}>
        {[{ label: 'Tất cả', value: false }, { label: 'Dưới 3 triệu', value: true }].map((filter) => (
          <Pressable key={filter.label} accessibilityRole="button" accessibilityState={{ selected: cheapOnly === filter.value }} onPress={() => setCheapOnly(filter.value)} style={[styles.filterChip, cheapOnly === filter.value && styles.filterChipSelected]}>
            <Text style={[styles.filterChipText, cheapOnly === filter.value && styles.filterChipTextSelected]}>{filter.label}</Text>
          </Pressable>
        ))}
        <Pressable accessibilityRole="button" onPress={() => router.push('/favorites')} style={styles.filterChip}><Text style={styles.filterChipText}>Đã lưu ♡</Text></Pressable>
      </View>

      {availableRooms.slice(0, 6).map((room) => <FeaturedRoom key={room.id} room={room} />)}
      {availableRooms.length === 0 && <Text style={styles.emptyText}>Chưa có phòng phù hợp với bộ lọc này.</Text>}
    </ScrollView>
  );
}

const quickActions: Action[] = [
  { label: 'Phòng trọ', icon: 'room', route: { pathname: '/rooms', params: { filter: 'all', mode: 'list', kind: 'all', propertyId: '' } }, tint: '#EAF3FF' },
  { label: 'Người thuê', icon: 'people', route: '/tenants', tint: '#EAF3FF' },
  { label: 'Hóa đơn', icon: 'invoice', route: '/invoices', tint: '#EAF3FF' },
  { label: 'Sửa chữa', icon: 'repair', route: '/repairs', tint: '#EAF3FF' },
  { label: 'Thống kê', icon: 'chart', route: '/revenue', tint: '#EAF3FF' },
  { label: 'Cài đặt', icon: 'settings', route: '/profile', tint: '#EAF3FF' },
];
const browseAction: Action = { label: 'Tìm phòng', icon: 'map', route: '/find-room', tint: '#EAF3FF' };
const campaignAction: Action = { label: 'Quảng cáo và khuyến mãi', icon: 'energy', route: '/landlord-campaigns', tint: '#EAF3FF' };

export function HostManagement() {
  const features = useBackendFeatures();
  const actions: Action[] = [...quickActions,
    { label: 'Khu trọ', icon: 'home', route: '/properties', tint: '#EAF3FF' },
    { label: 'Yêu cầu thuê', icon: 'people', route: '/requests', tint: '#EAF3FF' },
    ...(backendUrl ? [{ label: 'Thanh toán', icon: 'invoice', route: '/payments' as const, tint: '#EAF3FF' }] : [])];
  if (marketplaceEnabled) actions.push(browseAction,
    { label: 'Phòng đang cho thuê', icon: 'room', route: '/landlord-listings', tint: '#EAF3FF' });
  if (backendUrl) actions.push(campaignAction);
  if (features?.referralPrograms) actions.push({ label: 'Giới thiệu', icon: 'people', route: '/landlord-referrals', tint: '#EAF3FF' });
  return <ScrollView contentContainerStyle={styles.page}>
    <View style={styles.managementGrid}>{actions.map(action => <QuickAction key={action.label} action={action} compact />)}</View>
  </ScrollView>;
}

export function HostDashboard() {
  const store = useRental();
  const features = useBackendFeatures();
  const thisMonth = currentFinanceMonth();
  const finance = useFinanceReport<FinanceSummary>(`/landlord/finance?month=${thisMonth}`, store.currentUser?.id);
  const totalRooms = store.rooms.length;
  const occupied = store.rooms.filter((room) => room.status === 'occupied').length;
  const vacant = store.rooms.filter((room) => room.status === 'vacant').length;
  const occupancy = totalRooms ? Math.round((occupied / totalRooms) * 100) : 0;
  const requests = store.inquiries.filter((item) => item.status === 'new').slice(0, 4);
  const featuredRoom = store.rooms.find((room) => room.status === 'vacant') ?? store.rooms[0];
  const featuredPhoto = getRoomPhoto(featuredRoom);
  const stats = [
    { label: 'Tổng số phòng', value: totalRooms, icon: 'room', color: '#EAF3FF', filter: 'all', mode: 'list' },
    { label: 'Đang cho thuê', value: occupied, icon: 'people', color: '#ECF8F2', filter: 'occupied', mode: 'list' },
    { label: 'Phòng trống', value: vacant, icon: 'room', color: '#F0EEFF', filter: 'vacant', mode: 'list' },
    { label: 'Tỷ lệ lấp đầy', value: `${occupancy}%`, icon: 'chart', color: '#FFF3E9', filter: 'all', mode: 'occupancy' },
  ] as const;
  const tools = [...quickActions, ...(marketplaceEnabled ? [browseAction] : [])];

  return (
    <ScrollView contentContainerStyle={styles.page} showsVerticalScrollIndicator={false}>
      <View style={styles.topBar}>
        <View style={styles.greetingGroup}>
          <View style={styles.avatar}><Text style={styles.avatarText}>{(store.currentUser?.fullName ?? 'C').slice(0, 1).toUpperCase()}</Text></View>
          <View style={styles.greetingCopy}>
            <Text style={styles.eyebrow}>CHỦ TRỌ</Text>
            <Text style={styles.greeting}>Xin chào, {store.currentUser?.fullName?.split(' ').slice(-1)[0] ?? 'bạn'}</Text>
          </View>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel="Thông báo" onPress={() => router.push('/notifications')} style={styles.iconButton}>
          <SymbolView name={{ ios: 'bell', android: 'notifications', web: 'notifications' }} tintColor={INK} size={22} /><View style={styles.notificationDot} />
        </Pressable>
      </View>

      <Pressable accessibilityRole="button" accessibilityHint="Mở báo cáo doanh thu"
        onPress={() => router.navigate('/revenue')} style={styles.revenueCard}>
        <Text style={styles.revenueMonth}>Tổng quan · {formatPeriod(thisMonth)}</Text>
        <PlainView style={styles.revenueLine}>
          <PlainView><Text style={styles.revenueLabel}>Doanh thu đã thu</Text><Text style={styles.revenueValue}>{
            finance.data ? formatVnd(Number(finance.data.received)) : finance.loading ? 'Đang tải…' : '—'}</Text></PlainView>
          <PlainView style={styles.revenueCoin}><SymbolView name={{ ios: 'creditcard.fill', android: 'payments', web: 'payments' }} tintColor="#FFFFFF" size={28} /></PlainView>
        </PlainView>
        <Text style={styles.revenueLinkText}>{finance.error ? 'Chưa tải được doanh thu · Mở báo cáo để thử lại' : 'Xem báo cáo doanh thu  ›'}</Text>
      </Pressable>

      {featuredRoom && featuredPhoto && (
        <Pressable accessibilityRole="button" onPress={() => router.navigate({ pathname: '/room/[id]', params: { id: featuredRoom.id } })} style={styles.hostPhotoCard}>
          <Image source={featuredPhoto.source} style={styles.hostRoomPhoto} resizeMode="cover" />
          <View style={styles.hostPhotoCopy}>
            <Text style={styles.hostPhotoEyebrow}>PHÒNG NỔI BẬT</Text>
            <Text style={styles.hostPhotoTitle}>Phòng {featuredRoom.code}</Text>
            <Text style={styles.hostPhotoPrice}>{formatVnd(featuredRoom.price)} / tháng</Text>
            {featuredPhoto.isIllustration && <Text style={styles.hostPhotoNote}>Ảnh minh họa</Text>}
            <Text style={styles.hostPhotoLink}>Quản lý phòng ›</Text>
          </View>
        </Pressable>
      )}

      <View style={styles.statsGrid}>{stats.map((item) => (
        <Pressable key={item.label} accessibilityRole="button" style={styles.statCard}
          onPress={() => router.navigate({ pathname: '/rooms', params: { filter: item.filter, mode: item.mode, kind: 'all', propertyId: '' } })}>
          <View style={[styles.statIcon, { backgroundColor: item.color }]}><SymbolView name={SYMBOLS[item.icon]} tintColor={BLUE} size={19} /></View>
          <Text style={styles.statValue}>{item.value}</Text><Text style={styles.statLabel}>{item.label}</Text>
        </Pressable>
      ))}</View>

      <View style={styles.sectionHeader}><Text style={styles.sectionTitle}>Quản lý nhanh</Text><Pressable accessibilityRole="button" onPress={() => router.navigate('/management')}><Text style={styles.seeAll}>Tất cả ›</Text></Pressable></View>
      {backendUrl && <Pressable accessibilityRole="button" accessibilityLabel={campaignAction.label}
        onPress={() => router.navigate(campaignAction.route)} style={styles.campaignShortcut}>
        <SymbolView name={SYMBOLS.energy} tintColor={BLUE} size={22} />
        <Text style={styles.campaignLabel}>{campaignAction.label}</Text>
        <Text style={styles.seeAll}>›</Text>
      </Pressable>}
      <View style={styles.managementGrid}>{tools.map((action) => <QuickAction key={action.label} action={action} compact />)}</View>
      {features && !features.campaigns && <Text style={styles.sectionSub}>Quảng cáo và khuyến mãi đang tạm tắt trên máy chủ này.</Text>}

      <View style={styles.sectionHeader}><View><Text style={styles.sectionTitle}>Yêu cầu mới</Text><Text style={styles.sectionSub}>Khách đang quan tâm phòng của bạn</Text></View><Pressable onPress={() => router.push('/requests')}><Text style={styles.seeAll}>Xem tất cả ›</Text></Pressable></View>
      {requests.map((request) => {
        const room = store.roomById(request.roomId);
        return <Pressable accessibilityRole="button" key={request.id} onPress={() => router.push('/requests')} style={styles.requestCard}>
          <View style={styles.requestAvatar}><Text style={styles.requestAvatarText}>{request.name.slice(0, 1).toUpperCase()}</Text></View>
          <View style={styles.requestCopy}><Text style={styles.requestName}>{request.name}</Text><Text numberOfLines={1} style={styles.requestText}>Muốn xem phòng {room?.code ?? ''} · {request.message}</Text></View>
          <SymbolView name={{ ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right' }} tintColor="#9AA6B7" size={17} />
        </Pressable>;
      })}
      {!requests.length && <View style={styles.emptyRequests}><Text style={styles.emptyText}>{store.dataLoading
        ? 'Đang tải yêu cầu thuê…' : store.dataError || 'Chưa có yêu cầu thuê mới.'}</Text></View>}
    </ScrollView>
  );
}

export default function Home() {
  const { userRole } = useRental();
  return userRole === 'host' ? <HostDashboard /> : <TenantHome />;
}

const styles = StyleSheet.create({
  page: { width: '100%', maxWidth: 560, alignSelf: 'center', padding: 16, paddingTop: 10, paddingBottom: 32, gap: 15, backgroundColor: '#F7F9FC' },
  topBar: { minHeight: 53, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  greetingGroup: { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 },
  avatar: { width: 39, height: 39, borderRadius: 20, backgroundColor: '#DAE9FF', borderWidth: 1, borderColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: BLUE, fontSize: 16, fontWeight: '800' },
  greetingCopy: { gap: 1, flex: 1 },
  eyebrow: { color: MUTED, fontSize: 9, fontWeight: '700', letterSpacing: 0.6 },
  greeting: { color: INK, fontSize: 16, fontWeight: '700' },
  wave: { color: '#F4B740' },
  iconButton: { width: 39, height: 39, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E8EDF4' },
  notificationDot: { position: 'absolute', top: 7, right: 8, width: 7, height: 7, borderRadius: 5, backgroundColor: '#F05062', borderWidth: 1, borderColor: '#FFFFFF' },
  searchBox: { height: 47, borderRadius: 13, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E7ECF3', paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 9 },
  searchHint: { color: '#8793A5', fontSize: 12, flex: 1 },
  filterIcon: { width: 31, height: 31, borderRadius: 9, backgroundColor: '#EDF5FF', alignItems: 'center', justifyContent: 'center' },
  actionGrid: { flexDirection: 'row', justifyContent: 'space-between', gap: 5 },
  quickAction: { flex: 1, minWidth: 0, alignItems: 'center', gap: 6, paddingVertical: 4 },
  quickIcon: { width: 43, height: 43, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  quickLabel: { color: '#435168', fontSize: 10, fontWeight: '600', textAlign: 'center' },
  promoCard: { minHeight: 115, borderRadius: 16, overflow: 'hidden', backgroundColor: '#0866D9', flexDirection: 'row', padding: 13, alignItems: 'center' },
  promoCopy: { flex: 1, gap: 3, zIndex: 1 },
  promoTitle: { color: '#FFFFFF', fontSize: 15, lineHeight: 19, fontWeight: '800', marginBottom: 2 },
  promoLine: { color: '#E6F1FF', fontSize: 9, lineHeight: 13 },
  promoArt: { width: 106, height: 91, borderRadius: 13, overflow: 'hidden', borderWidth: 2, borderColor: 'rgba(255,255,255,0.72)' },
  promoPhoto: { width: '100%', height: '100%' },
  promoPhotoBadge: { position: 'absolute', left: 5, right: 5, bottom: 5, borderRadius: 7, alignItems: 'center', backgroundColor: 'rgba(18,39,67,0.78)', paddingVertical: 4 },
  promoPhotoBadgeText: { color: '#FFFFFF', fontSize: 7, fontWeight: '700' },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 1 },
  sectionTitle: { color: INK, fontSize: 15, fontWeight: '800' },
  sectionSub: { color: MUTED, fontSize: 10, marginTop: 2 },
  seeAll: { color: BLUE, fontSize: 10, fontWeight: '700' },
  filterRow: { flexDirection: 'row', alignItems: 'center', gap: 7, marginTop: -7 },
  filterChip: { paddingVertical: 7, paddingHorizontal: 11, borderRadius: 20, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E5EBF3' },
  filterChipSelected: { backgroundColor: '#EAF3FF', borderColor: '#B7D7FF' },
  filterChipText: { color: '#607086', fontSize: 10, fontWeight: '600' },
  filterChipTextSelected: { color: BLUE },
  roomCard: { borderRadius: 15, overflow: 'hidden', backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E8EDF4' },
  roomPhoto: { width: '100%', height: 170, backgroundColor: '#E7F1FC' },
  roomPhotoWrap: { position: 'relative' },
  illustrationBadge: { position: 'absolute', left: 9, bottom: 9, borderRadius: 8, backgroundColor: 'rgba(22,36,56,0.76)', paddingHorizontal: 8, paddingVertical: 4 },
  illustrationBadgeText: { color: '#FFFFFF', fontSize: 9, fontWeight: '700' },
  roomPhotoPlaceholder: { width: '100%', height: 170, alignItems: 'center', justifyContent: 'center', backgroundColor: '#E9F2FC', gap: 7 },
  placeholderText: { color: '#75869D', fontSize: 10 },
  roomDetails: { padding: 11, gap: 7 },
  roomTitleLine: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  roomTitle: { color: INK, fontSize: 14, fontWeight: '800', flex: 1 },
  roomTag: { color: '#23834B', backgroundColor: '#E7F7EE', overflow: 'hidden', paddingHorizontal: 7, paddingVertical: 3, borderRadius: 7, fontSize: 9, fontWeight: '700' },
  roomAddress: { color: '#64748A', fontSize: 10 },
  roomMeta: { flexDirection: 'row', gap: 11, alignItems: 'center' },
  metaText: { color: '#68778C', fontSize: 10 },
  roomPrice: { color: BLUE, fontSize: 14, fontWeight: '800' },
  perMonth: { color: '#6A778B', fontSize: 10, fontWeight: '500' },
  favoriteButton: { position: 'absolute', right: 10, top: 10, width: 34, height: 34, borderRadius: 18, backgroundColor: '#FFFFFF', alignItems: 'center', justifyContent: 'center', elevation: 2 },
  emptyText: { color: MUTED, textAlign: 'center', fontSize: 12, paddingVertical: 12 },
  revenueCard: { backgroundColor: '#0755B7', borderRadius: 16, padding: 15, gap: 10 },
  revenueMonth: { color: '#EBF3FF', fontSize: 12, fontWeight: '600' },
  revenueLine: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  revenueLabel: { color: '#FFFFFF', fontSize: 12 },
  revenueValue: { color: '#FFFFFF', fontSize: 23, lineHeight: 30, fontWeight: '800' },
  revenueCoin: { width: 46, height: 46, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.18)' },
  revenueLinkText: { color: '#EBF3FF', fontSize: 12, fontWeight: '700' },
  hostPhotoCard: { minHeight: 116, flexDirection: 'row', overflow: 'hidden', borderRadius: 15, borderWidth: 1, borderColor: '#E5EBF3', backgroundColor: '#FFFFFF' },
  hostRoomPhoto: { width: 128, minHeight: 116, backgroundColor: '#EAF3FF' },
  hostPhotoCopy: { flex: 1, justifyContent: 'center', gap: 4, paddingHorizontal: 12, paddingVertical: 10 },
  hostPhotoEyebrow: { color: '#74839A', fontSize: 8, fontWeight: '800', letterSpacing: 0.5 },
  hostPhotoTitle: { color: INK, fontSize: 14, fontWeight: '800' },
  hostPhotoPrice: { color: BLUE, fontSize: 11, fontWeight: '700' },
  hostPhotoNote: { color: '#8A6B37', fontSize: 8, fontWeight: '600' },
  hostPhotoLink: { color: BLUE, fontSize: 9, fontWeight: '700', marginTop: 2 },
  statsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 9 },
  statCard: { flexBasis: '48%', flexGrow: 1, minHeight: 87, borderRadius: 13, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#EBEFF5', padding: 10, gap: 5 },
  statIcon: { width: 27, height: 27, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  statValue: { color: INK, fontSize: 16, fontWeight: '800' },
  statLabel: { color: MUTED, fontSize: 9 },
  managementGrid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 13, paddingVertical: 4 },
  campaignShortcut: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 10,
    borderRadius: 12, paddingHorizontal: 14, backgroundColor: '#EAF3FF' },
  campaignLabel: { flex: 1, color: INK, fontSize: 14, fontWeight: '700' },
  managementAction: { flexBasis: '25%', flexGrow: 0, flexShrink: 0 },
  requestCard: { minHeight: 58, flexDirection: 'row', alignItems: 'center', gap: 9, padding: 10, borderRadius: 12, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E9EDF3' },
  requestAvatar: { width: 34, height: 34, borderRadius: 18, backgroundColor: '#E6F1FF', alignItems: 'center', justifyContent: 'center' },
  requestAvatarText: { color: BLUE, fontSize: 13, fontWeight: '800' },
  requestCopy: { flex: 1, gap: 3 },
  requestName: { color: INK, fontSize: 11, fontWeight: '700' },
  requestText: { color: MUTED, fontSize: 9 },
  emptyRequests: { borderRadius: 12, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E9EDF3' },
});
