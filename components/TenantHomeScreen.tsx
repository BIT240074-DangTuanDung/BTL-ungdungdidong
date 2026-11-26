import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Image, Pressable, RefreshControl, ScrollView, Share, StyleSheet, View, useWindowDimensions, type ScrollViewInstance } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { SymbolView } from 'expo-symbols';
import { router, useFocusEffect, type Href } from 'expo-router';
import { Text, TextInput } from './Themed';
import { Card, PrimaryButton } from './ui';
import { TenantRentalSummary } from './TenantRentalSummary';
import { MarketplaceRoomCard } from './MarketplaceRoomCard';
import { useBackendFeatures } from './FeatureAccess';
import { useReferralTime } from './ReferralHub';
import { useRental } from '@/context/RentalContext';
import { request, roomImageSource } from '@/lib/backend';
import { formatVnd, formatPeriod, INVOICE_STATUS_LABEL } from '@/lib/format';
import { campaignLocalTime, discountPeriodLabel, type PublicCampaign, type PublicPropertyAdvertisement } from '@/lib/campaigns';
import type { Listing } from '@/lib/marketplace';

type ListingOffer = { listing: Listing; campaign: PublicCampaign };
type Offer = ListingOffer | (PublicPropertyAdvertisement & { listing: null; image?: string | null });
type SymbolName = React.ComponentProps<typeof SymbolView>['name'];

function useHomeSection<T>(path: string | null, revision: number) {
  const [result, setResult] = useState<{ key: string; data: T[]; loading: boolean; error: string }>({ key: '', data: [], loading: false, error: '' });
  const [attempt, setAttempt] = useState(0);
  const key = path + ':' + revision + ':' + attempt;
  useFocusEffect(useCallback(() => {
    if (!path) return;
    let active = true;
    setResult({ key, data: [], loading: true, error: '' });
    void request<T[]>(path).then(data => {
      if (active) setResult({ key, data, loading: false, error: '' });
    }).catch(error => {
      if (active) setResult({ key, data: [], loading: false,
        error: error instanceof Error ? error.message : 'Chưa tải được dữ liệu. Vui lòng thử lại.' });
    });
    return () => { active = false; };
  }, [path, key]));
  const current = path && result.key === key;
  return { data: current ? result.data : [], loading: !!path && (!current || result.loading), error: current ? result.error : '',
    retry: () => setAttempt(value => value + 1) };
}

const icons = {
  bell: { ios: 'bell', android: 'notifications', web: 'notifications' },
  search: { ios: 'magnifyingglass', android: 'search', web: 'search' },
  filter: { ios: 'slider.horizontal.3', android: 'tune', web: 'tune' },
  heart: { ios: 'heart', android: 'favorite_border', web: 'favorite_border' },
  request: { ios: 'paperplane', android: 'send', web: 'send' },
  invoice: { ios: 'creditcard', android: 'receipt_long', web: 'receipt_long' },
  repair: { ios: 'wrench.and.screwdriver', android: 'build', web: 'build' },
  gift: { ios: 'gift', android: 'card_giftcard', web: 'card_giftcard' },
  ad: { ios: 'megaphone', android: 'campaign', web: 'campaign' },
} satisfies Record<string, SymbolName>;

function Shortcut({ label, icon, onPress }: { label: string; icon: SymbolName; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={styles.shortcut}>
    <View style={styles.shortcutIcon}><SymbolView name={icon} size={21} tintColor="#0755B7" /></View>
    <Text style={styles.shortcutText}>{label}</Text>
  </Pressable>;
}

function SectionError({ error, retry }: { error: string; retry: () => void }) {
  return <Card>
    <Text style={styles.error} accessibilityRole="alert">{error}</Text>
    <PrimaryButton title="Thử lại" tone="ghost" onPress={retry} />
  </Card>;
}

function SectionTitle({ title, destination }: { title: string; destination?: Href }) {
  return <View style={styles.sectionTitle}>
    <Text accessibilityRole="header" style={styles.heading}>{title}</Text>
    {destination && <Pressable accessibilityRole="link" accessibilityLabel={'Xem tất cả · ' + title}
      style={styles.textLink} onPress={() => router.push(destination)}>
      <Text style={styles.link}>Xem tất cả</Text>
    </Pressable>}
  </View>;
}

export default function TenantHomeScreen() {
  const rental = useRental();
  return rental.currentUser?.role === 'tenant' ? <TenantHome key={rental.currentUser.id} /> : null;
}

function TenantHome() {
  const { currentUser, currentTenantId, rooms, invoices, refresh, dataLoading, dataError } = useRental();
  const features = useBackendFeatures();
  const [query, setQuery] = useState('');
  const [revision, setRevision] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [hasActiveRoom, setHasActiveRoom] = useState(false);
  const scroll = useRef<ScrollViewInstance>(null);
  const bannerScroll = useRef<ScrollViewInstance>(null);
  const bannerIndex = useRef(0);
  const previousBannerKey = useRef('');
  const bannerMotion = useRef({ touch: false, drag: false, momentum: false });
  const resetBannerTimer = useRef<() => void>(() => {});
  const promoPosition = useRef(0);
  const { width } = useWindowDimensions();

  const market = useHomeSection<Listing>('/v1/public/listings?cursor=&limit=10&sort=newest', revision);
  const offers = useHomeSection<Offer>(features?.campaigns ? '/v1/public/listing-campaigns?propertyAds=1' : null, revision);
  const residentOffers = useHomeSection<Offer>(features?.campaigns ? '/v1/me/property-campaigns' : null, revision);
  const [shareError, setShareError] = useState('');
  const now = useReferralTime([...offers.data, ...residentOffers.data].map(row => row.campaign.endsAt));
  const visibleOffers = offers.data.filter(row => Date.parse(row.campaign.endsAt) > now);
  const fromYourLandlord = residentOffers.data.filter(row => Date.parse(row.campaign.endsAt) > now);
  const residentAds = new Set(fromYourLandlord.filter(offer => !offer.listing).map(offer => offer.campaign.id));
  const bannerWidth = Math.max(1, Math.min(width - 58, 340));
  const bannerStep = bannerWidth + 10;
  const bannerKey = visibleOffers.map(offer => offer.campaign.id).join(',');
  const bannerCount = visibleOffers.length;
  useFocusEffect(useCallback(() => {
    if (previousBannerKey.current !== bannerKey) {
      previousBannerKey.current = bannerKey;
      bannerIndex.current = 0;
      bannerScroll.current?.scrollTo({ x: 0, animated: false });
    }
    if (bannerCount < 2) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let foreground = !AppState || AppState.currentState === 'active' || AppState.currentState == null;
    const schedule = () => {
      clearTimeout(timer);
      const { touch, drag, momentum } = bannerMotion.current;
      if (!foreground || touch || drag || momentum) return;
      timer = setTimeout(() => {
        bannerIndex.current = (bannerIndex.current + 1) % bannerCount;
        bannerScroll.current?.scrollTo({ x: bannerIndex.current * bannerStep, animated: true });
        schedule();
      }, 2000);
    };
    bannerIndex.current = Math.min(bannerIndex.current, bannerCount - 1);
    resetBannerTimer.current = schedule;
    const subscription = AppState?.addEventListener('change', state => {
      foreground = state === 'active';
      if (!foreground) bannerMotion.current = { touch: false, drag: false, momentum: false };
      schedule();
    });
    schedule();
    return () => {
      clearTimeout(timer);
      subscription?.remove();
      bannerMotion.current = { touch: false, drag: false, momentum: false };
      resetBannerTimer.current = () => {};
    };
  }, [bannerCount, bannerKey, bannerStep]));
  const bannerInteraction = (phase: keyof typeof bannerMotion.current, active: boolean) => {
    bannerMotion.current[phase] = active;
    resetBannerTimer.current();
  };
  const openProgram = ({ listing, campaign }: Offer) => router.push(listing
    ? { pathname: '/listing/[id]', params: { id: listing.id } }
    : { pathname: '/advertisement/[id]', params: { id: campaign.id, ...(features?.residentAdvertisementContacts && residentAds.has(campaign.id) ? { resident: '1' } : {}) } });
  async function shareProgram(offer: Offer) {
    setShareError('');
    const { campaign } = offer;
    try {
      await Share.share({ message: [campaign.title, campaign.description,
        offer.listing ? offer.listing.address : offer.property.address,
        campaign.firstMonthRent === null ? '' : 'Giá thuê ' + discountPeriodLabel(campaign.discountPeriods) + ': ' +
          formatVnd(Number(campaign.firstMonthRent)) + ' mỗi kỳ',
        campaign.conditions, 'Đến ' + campaignLocalTime(campaign.endsAt), 'Xem trên TroHome'].filter(Boolean).join('\n') });
    } catch { setShareError('Chưa chia sẻ được chương trình. Vui lòng thử lại.'); }
  }
  const promoRooms = new Map<string, ListingOffer>();
  for (const offer of visibleOffers) {
    if (offer.listing && offer.campaign.kind === 'PROMOTION' && !promoRooms.has(offer.listing.roomId)) promoRooms.set(offer.listing.roomId, offer);
  }

  const available = market.data.filter((listing, index, rows) =>
    !promoRooms.has(listing.roomId) && rows.findIndex(row => row.roomId === listing.roomId) === index);
  const newRooms = available.slice(0, 3);
  const otherRooms = available.slice(3, 7);

  const tenantId = currentTenantId ?? currentUser?.tenantId;
  const outstanding = tenantId ? invoices.filter(row => row.tenantId === tenantId && row.status !== 'paid')
    .sort((a, b) => (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999')) : [];
  const name = currentUser?.fullName.trim().split(/\s+/).at(-1);
  const openSearch = (filter = false) => router.push({ pathname: '/find-room', params: { q: query.trim(), ...(filter ? { filters: '1' } : {}) } });
  const all = { pathname: '/find-room', params: { sort: 'newest' } } as const;
  const refreshHome = async () => {
    if (refreshing) return;
    setRefreshing(true);
    setRevision(value => value + 1);
    try { await refresh(); }
    catch { /* The account data error is rendered by the tab layout. */ }
    finally { setRefreshing(false); }
  };

  return <SafeAreaView edges={['top']} style={styles.safe}>
    <ScrollView ref={scroll} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refreshHome()} tintColor="#0755B7" />}
      contentContainerStyle={styles.page}>
      <View style={styles.header}>
        <View style={styles.greeting}>
          <Text style={styles.brand}>TroHome</Text>
          <Text style={styles.greetingText} accessibilityRole="header">{name ? 'Chào ' + name : 'Chào bạn'}</Text>
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel="Thông báo" style={styles.iconButton}
          onPress={() => router.push('/notifications')}>
          <SymbolView name={icons.bell} size={22} tintColor="#0755B7" />
        </Pressable>
      </View>
      <View style={styles.search}>
        <Pressable accessibilityRole="button" accessibilityLabel="Tìm phòng" style={styles.iconButton} onPress={() => openSearch()}>
          <SymbolView name={icons.search} size={21} tintColor="#0755B7" />
        </Pressable>
        <TextInput accessibilityLabel="Tìm theo khu vực hoặc tên phòng" placeholder="Khu vực hoặc tên phòng"
          placeholderTextColor="#536B83" returnKeyType="search" maxLength={100} value={query} onChangeText={setQuery}
          onSubmitEditing={() => openSearch()} style={styles.searchInput} />
        <Pressable accessibilityRole="button" accessibilityLabel="Bộ lọc phòng" style={styles.iconButton}
          onPress={() => openSearch(true)}>
          <SymbolView name={icons.filter} size={22} tintColor="#0755B7" />
        </Pressable>
      </View>

      <TenantRentalSummary revision={revision} onActiveChange={setHasActiveRoom} />

      {fromYourLandlord.length > 0 && <View style={styles.section}>
        <SectionTitle title="Chương trình từ chủ trọ của bạn" />
        {fromYourLandlord.slice(0, 3).map(offer => {
          const { campaign } = offer;
          const image = offer.listing ? offer.listing.images[0] : offer.image;
          return <Card key={campaign.id}>
            {!!image && <Image source={roomImageSource(image)} style={{ width: '100%', height: 130, borderRadius: 8 }} />}
            <Text style={styles.heading}>{campaign.title}</Text>
            <Text>{campaign.description}</Text>
            {!!campaign.conditions && <Text>{campaign.conditions}</Text>}
            {campaign.firstMonthRent !== null && <Text>Giá thuê {discountPeriodLabel(campaign.discountPeriods)}: {formatVnd(Number(campaign.firstMonthRent))} mỗi kỳ</Text>}
            <Text>Đến {campaignLocalTime(campaign.endsAt)}</Text>
            <PrimaryButton title="Xem chi tiết chương trình" tone="ghost" onPress={() => openProgram(offer)} />
            <PrimaryButton title="Chia sẻ cho bạn bè" tone="ghost" onPress={() => void shareProgram(offer)} />
          </Card>;
        })}
        {!!shareError && <Text accessibilityRole="alert">{shareError}</Text>}
      </View>}
      {!!residentOffers.error && <SectionError error="Chưa tải được chương trình từ chủ trọ của bạn." retry={residentOffers.retry} />}

      {offers.error ? <SectionError error={'Chưa tải được ưu đãi. ' + offers.error} retry={offers.retry} /> :
        offers.loading && !visibleOffers.length ? <ActivityIndicator accessibilityLabel="Đang tải ưu đãi" color="#0755B7" /> :
        visibleOffers.length > 0 ? <View style={styles.section}>
          <SectionTitle title="Ưu đãi và quảng cáo" />
          <ScrollView ref={bannerScroll} horizontal showsHorizontalScrollIndicator
            snapToInterval={bannerStep} decelerationRate="fast" scrollEventThrottle={32}
            contentContainerStyle={[styles.banners, { paddingRight: Math.max(0, Math.min(width, 650) - 32 - bannerWidth) }]}
            onTouchStart={() => bannerInteraction('touch', true)} onTouchEnd={() => bannerInteraction('touch', false)}
            onTouchCancel={() => bannerInteraction('touch', false)}
            onScrollBeginDrag={() => bannerInteraction('drag', true)} onScrollEndDrag={() => bannerInteraction('drag', false)}
            onMomentumScrollBegin={() => bannerInteraction('momentum', true)} onMomentumScrollEnd={() => bannerInteraction('momentum', false)}
            onScroll={event => {
              const { touch, drag, momentum } = bannerMotion.current;
              if (touch || drag || momentum) bannerIndex.current = Math.max(0, Math.min(bannerCount - 1, Math.round(event.nativeEvent.contentOffset.x / bannerStep)));
            }}>
            {visibleOffers.map(offer => {
              const { campaign } = offer;
              return <Pressable key={campaign.id} accessibilityRole="link"
              accessibilityLabel={(campaign.kind === 'PROMOTION' ? 'Xem ưu đãi ' : 'Xem quảng cáo ') + campaign.title}
              style={[styles.banner, { width: bannerWidth }]}
              onPress={() => openProgram(offer)}>
              <SymbolView name={campaign.kind === 'PROMOTION' ? icons.gift : icons.ad} size={23} tintColor="#B9D8FF" />
              <Text style={styles.bannerKind}>{campaign.kind === 'PROMOTION' ? 'Khuyến mãi tiền thuê' : 'Quảng cáo'}</Text>
              <Text numberOfLines={2} style={styles.bannerTitle}>{campaign.title}</Text>
              <Text numberOfLines={2} style={styles.bannerDetail}>{campaign.description}</Text>
              {!!campaign.conditions && <Text numberOfLines={2} style={styles.bannerDetail}>{campaign.conditions}</Text>}
              {campaign.firstMonthRent !== null && <Text style={styles.bannerAmount}>
                {formatVnd(Number(campaign.originalRent))} → {formatVnd(Number(campaign.firstMonthRent))} · {discountPeriodLabel(campaign.discountPeriods)}
              </Text>}
              <Text style={styles.bannerDetail}>Đến {campaignLocalTime(campaign.endsAt).slice(0, 10)}</Text>
              <Text style={styles.bannerAction}>Xem chi tiết ›</Text>
            </Pressable>;
            })}
          </ScrollView>
        </View> : null}

      <View style={styles.section}>
        <SectionTitle title="Tiện ích nhanh" />
        <View style={styles.shortcuts}>
          {hasActiveRoom ? <>
            <Shortcut label="Hóa đơn" icon={icons.invoice} onPress={() => router.push('/invoices')} />
            <Shortcut label="Sửa chữa" icon={icons.repair} onPress={() => router.push('/repairs')} />
          </> : <>
            <Shortcut label="Tìm phòng" icon={icons.search} onPress={() => openSearch()} />
            <Shortcut label="Yêu thích" icon={icons.heart} onPress={() => router.push('/favorites')} />
            <Shortcut label="Yêu cầu thuê" icon={icons.request} onPress={() => router.push('/requests')} />
          </>}
          {promoRooms.size > 0 && <Shortcut label="Khuyến mãi" icon={icons.gift}
            onPress={() => scroll.current?.scrollTo({ y: promoPosition.current, animated: true })} />}
        </View>
      </View>

      {(hasActiveRoom || outstanding.length > 0) && <View style={styles.section}>
        <SectionTitle title="Hóa đơn cần thanh toán" destination="/invoices" />
        {outstanding.slice(0, 2).map(invoice => {
          const room = rooms.find(row => row.id === invoice.roomId);
          return <Card key={invoice.id}>
            <Text style={styles.heading}>{room ? 'Phòng ' + room.code + ' · ' : ''}{formatPeriod(invoice.period)}</Text>
            <Text style={styles.invoiceAmount}>{invoice.total == null ? 'Xem số tiền trong hóa đơn' : formatVnd(Number(invoice.total))}</Text>
            <Text>{INVOICE_STATUS_LABEL[invoice.status]}{invoice.dueDate ? ' · Hạn ' + new Date(invoice.dueDate).toLocaleDateString('vi-VN') : ''}</Text>
            <PrimaryButton title="Xem chi tiết hóa đơn" tone="ghost"
              onPress={() => router.push({ pathname: '/invoice/[id]', params: { id: invoice.id } })} />
          </Card>;
        })}
        {dataLoading && !outstanding.length && <ActivityIndicator accessibilityLabel="Đang tải hóa đơn" color="#0755B7" />}
        {dataError && !outstanding.length ? <SectionError error="Chưa tải đủ thông tin hóa đơn." retry={() => void refreshHome()} /> : null}
        {!dataLoading && !dataError && !outstanding.length && <Text style={styles.muted}>Bạn không có hóa đơn cần thanh toán.</Text>}
      </View>}

      {promoRooms.size > 0 && <View style={styles.section} onLayout={event => { promoPosition.current = event.nativeEvent.layout.y; }}>
        <SectionTitle title="Phòng có khuyến mãi" />
        {[...promoRooms.values()].slice(0, 3).map(({ listing, campaign }) =>
          <MarketplaceRoomCard key={listing.id} listing={listing} promotion={campaign} />)}
      </View>}
      {market.error ? <View style={styles.section}><SectionTitle title="Phòng đang cho thuê" destination={all} />
        <SectionError error={market.error} retry={market.retry} /></View> :
        market.loading && market.data.length === 0 ? <ActivityIndicator accessibilityLabel="Đang tải phòng trọ" color="#0755B7" /> :
        <>
          {newRooms.length > 0 && <View style={styles.section}>
            <SectionTitle title="Phòng mới đăng" destination={all} />
            {newRooms.map(listing => <MarketplaceRoomCard key={listing.id} listing={listing} />)}
          </View>}
          {(otherRooms.length > 0 || market.data.length === 0) && <View style={styles.section}>
            <SectionTitle title="Phòng đang cho thuê" destination="/find-room" />
            {otherRooms.map(listing => <MarketplaceRoomCard key={listing.id} listing={listing} />)}
            {!market.data.length && <Text style={styles.muted}>Chưa có phòng đang cho thuê.</Text>}
          </View>}
        </>}
      <PrimaryButton title="Xem tất cả phòng" tone="ghost" onPress={() => router.push('/find-room')} />
    </ScrollView>
  </SafeAreaView>;
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#F5F8FD' },
  page: { width: '100%', maxWidth: 650, alignSelf: 'center', padding: 16, paddingBottom: 36, gap: 20 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  greeting: { flex: 1, gap: 3 },
  brand: { fontSize: 16, color: '#0755B7', fontWeight: '800' },
  greetingText: { color: '#163253', fontWeight: '800', fontSize: 26 },
  heading: { fontSize: 17, fontWeight: '800', color: '#163253', flexShrink: 1 },
  muted: { color: '#455D76' },
  link: { color: '#0755B7', fontWeight: '700' },
  section: { gap: 10 },
  sectionTitle: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, minHeight: 36 },
  textLink: { minHeight: 44, justifyContent: 'center' },
  iconButton: { width: 44, height: 44, borderRadius: 14, justifyContent: 'center', alignItems: 'center', backgroundColor: '#EAF3FD' },
  search: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: '#DCE6F3', borderRadius: 16, backgroundColor: '#FFFFFF', padding: 4, gap: 6 },
  searchInput: { flex: 1, minWidth: 0, fontSize: 15, color: '#163253', minHeight: 44, backgroundColor: '#FFFFFF' },
  banners: { gap: 10 },
  banner: { backgroundColor: '#0755B7', borderRadius: 16, padding: 16, gap: 6, minHeight: 168 },
  bannerKind: { color: '#DFECFF', fontSize: 12, fontWeight: '700' },
  bannerTitle: { color: '#FFFFFF', fontSize: 19, fontWeight: '800' },
  bannerDetail: { color: '#F0F6FF', fontSize: 13 },
  bannerAmount: { color: '#FFFFFF', fontWeight: '800' },
  bannerAction: { color: '#FFFFFF', fontWeight: '700', marginTop: 3 },
  shortcuts: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  shortcut: { flexGrow: 1, flexBasis: '20%', minWidth: 68, borderRadius: 14, backgroundColor: '#FFFFFF', borderColor: '#DCE6F3',
    borderWidth: 1, gap: 6, padding: 6, alignItems: 'center', justifyContent: 'center' },
  shortcutIcon: { width: 40, height: 40, backgroundColor: '#EAF3FD', borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  shortcutText: { color: '#163253', fontWeight: '700', fontSize: 12, textAlign: 'center' },
  invoiceAmount: { color: '#0755B7', fontWeight: '800', fontSize: 17 },
  error: { color: '#963025' },
});
