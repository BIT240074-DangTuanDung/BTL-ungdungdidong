import { actionAlert } from '@/lib/action-feedback';
import {
  useCallback,
  useRef,
  useState } from 'react';
import {
  Image,
  Linking,
  ScrollView,
  View,
  } from 'react-native';
import { router, Stack, useFocusEffect,
  useLocalSearchParams } from 'expo-router';
import { Text,
  TextInput,
} from '@/components/Themed';
import { Card, PrimaryButton } from '@/components/ui';
import { hub } from '@/components/RoomHub';
import { useRental } from '@/context/RentalContext';
import { useBackendFeatures } from '@/components/FeatureAccess';
import { request, roomImageSource } from '@/lib/backend';
import type { Listing } from '@/lib/marketplace';
import { formatVnd } from '@/lib/format';
import { RoomIllustration } from '@/components/RoomIllustration';
import { PublicReviews } from '@/components/RentalReviews';
import { campaignLocalTime, discountPeriodLabel } from '@/lib/campaigns';
import { formatReferralRate } from '@/lib/referrals';

const screenOptions = { title: 'Chi tiết phòng trọ' };

export default function ListingDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <ListingContent key={id} id={id} />;
}

function ListingContent({ id }: { id: string }) {
  const store = useRental();
  const automaticPromotion = useBackendFeatures()?.promotionEngine === true;
  const actionLock = useRef(false);
  const [result, setResult] = useState<{ revision: number; item: Listing } | { revision: number; error: string }>(),
    [revision, setRevision] = useState(0),
    [busy, setBusy] = useState(false),
    [report, setReport] = useState('');
  const current = result?.revision === revision ? result : undefined;
  const item = current && 'item' in current ? current.item : undefined;
  const error = !id ? 'Không tìm thấy tin đăng.' : current && 'error' in current ? current.error : '';
  useFocusEffect(useCallback(() => {
    if (!id) return;
    setResult(undefined);
    let active = true;
    void request<Listing>('/v1/public/listings/' + encodeURIComponent(id))
      .then((value) => {
        if (active) setResult({ revision, item: value });
      })
      .catch((e) => {
        if (active) setResult({ revision, error: e instanceof Error ? e.message : 'Không tải được tin đăng. Vui lòng thử lại.' });
      });
    return () => {
      active = false;
    };
  }, [id, revision]));
  function signedIn() {
    if (store.currentUser) return true;
    router.navigate({
      pathname: '/auth/login',
      params: { returnTo: '/listing/' + id },
    });
    return false;
  }
  async function act(fn: () => Promise<unknown>) {
    if (actionLock.current || !signedIn()) return;
    actionLock.current = true;
    setBusy(true);
    try {
      await fn();
      actionAlert('Đã lưu', 'Yêu cầu của bạn đã được ghi nhận.');
    } catch (e) {
      actionAlert(
        'Chưa thực hiện được',
        e instanceof Error ? e.message : 'Hãy thử lại.',
      );
    } finally {
      actionLock.current = false;
      setBusy(false);
    }
  }
  if (!item || item.id !== id)
    return <View style={{ padding: 24, gap: 12 }}>
      <Stack.Screen options={screenOptions} />
      <Text accessibilityRole={error ? 'alert' : undefined}>{error || 'Đang tải tin đăng…'}</Text>
      {!!error && <PrimaryButton title="Thử lại" onPress={() => setRevision(value => value + 1)} />}
    </View>;
  const owner = item.room?.property.owner;
  return (
    <ScrollView contentContainerStyle={hub.page}>
      <Stack.Screen options={screenOptions} />
      {!item.images.length && <RoomIllustration />}
      <ScrollView horizontal>
        {item.images.map((uri, index) => (
          <Image
            key={uri}
            source={roomImageSource(uri)}
            accessible
            accessibilityLabel={`Ảnh ${index + 1} của ${item.title}`}
            style={{
              width: 300,
              height: 230,
              borderRadius: 14,
              marginRight: 10,
            }}
          />
        ))}
      </ScrollView>
      <Text style={hub.title}>{item.title}</Text>
      <Text style={hub.price}>{formatVnd(Number(item.price))}/tháng</Text>
      <Text>
        {item.address} · {item.area} m²
      </Text>
      {!!item.room?.property.name && <Text>Khu trọ · {item.room.property.name}</Text>}
      {!!item.room?.maxOccupants && <Text>Sức chứa tối đa {item.room.maxOccupants} người</Text>}
      <Text>{item.description}</Text>
      <Text>{item.amenities.join(' · ')}</Text>
      {item.campaigns?.map(campaign => <Card key={campaign.id}>
        <Text style={hub.section}>{campaign.title}</Text>
        <Text style={hub.subtitle}>{campaign.kind === 'ADVERTISEMENT' ? 'Quảng cáo' : 'Khuyến mãi tiền thuê'}</Text>
        <Text>{campaign.description}</Text>
        {campaign.conditions ? <Text>Điều kiện: {campaign.conditions}</Text> : null}
        <Text>Đến {campaignLocalTime(campaign.endsAt)} (giờ Việt Nam)</Text>
        {campaign.firstMonthRent !== null && <>
          <Text>Giá gốc {formatVnd(Number(campaign.originalRent))} · Giảm {formatVnd(Number(campaign.discountAmount))}</Text>
          <Text style={hub.price}>{formatVnd(Number(campaign.firstMonthRent))} mỗi kỳ · {discountPeriodLabel(campaign.discountPeriods)}</Text>
          {(!store.currentUser || store.currentUser.role === 'tenant') &&
            <PrimaryButton title={automaticPromotion ? 'Kiểm tra ưu đãi dành cho bạn' :
              store.currentUser ? 'Chọn ưu đãi này' : 'Đăng nhập để chọn ưu đãi'} onPress={() => {
              if (!signedIn()) return;
              router.push({ pathname: '/inquiry-request', params: {
                roomId: item.roomId, listingId: item.id, title: item.title, campaignId: campaign.id,
                ...(item.referralPrograms?.length ? { showReferrals: '1' } : {}),
              } });
            }} />}
        </>}
      </Card>)}
      {item.referralPrograms?.map(program => <Card key={program.id}>
        <Text style={hub.section}>{program.title}</Text>
        <Text>Hoa hồng giới thiệu · {formatReferralRate(program.rateType, program.rateValue)}</Text>
        <Text>{program.conditions}</Text>
        <Text>Đến {campaignLocalTime(program.endsAt)} (giờ Việt Nam)</Text>
      </Card>)}
      {owner && (
        <Card>
          <Text style={hub.section}>{owner.landlordProfile.displayName}</Text>
          <Text>{owner.landlordProfile.bio}</Text>
          {item.room?.propertyId && <PrimaryButton title="Xem hồ sơ khu trọ và đánh giá" tone="ghost"
            onPress={() => router.push({ pathname: '/public-property/[id]', params: { id: item.room!.propertyId } })} />}
          <PrimaryButton
            title="Xem thông tin chủ trọ"
            tone="ghost"
            onPress={() =>
              router.push({
                pathname: '/landlord/[id]',
                params: { id: owner.id },
              })
            }
          />
          {!!owner.landlordProfile.publicPhone && (
            <PrimaryButton
              title="Liên hệ chủ trọ"
              onPress={() => {
                if (signedIn())
                  void Linking.openURL(
                    'tel:' +
                      owner.landlordProfile.publicPhone?.replace(
                        /[^+0-9]/g,
                        '',
                      ),
                  ).catch(() => actionAlert('Không thể mở cuộc gọi'));
              }}
            />
          )}
        </Card>
      )}
      <PrimaryButton
        title={
          store.currentUser?.favorites?.includes(item.roomId)
            ? 'Bỏ yêu thích'
            : 'Lưu yêu thích'
        }
        disabled={busy}
        tone="ghost"
        onPress={() => void act(() => store.toggleFavorite(item.roomId))}
      />
      {store.currentUser?.role !== 'host' &&
        store.currentUser?.role !== 'admin' && (
          <>
            <PrimaryButton
              title="Gửi yêu cầu thuê"
              disabled={busy}
              onPress={() => {
                router.push({ pathname: '/inquiry-request', params: {
                  roomId: item.roomId, listingId: item.id, title: item.title,
                  ...(item.campaigns?.some(campaign => campaign.kind === 'PROMOTION') ? { showOffers: '1' } : {}),
                  ...(item.referralPrograms?.length ? { showReferrals: '1' } : {}),
                } });
              }}
            />
            <Card>
              <Text style={hub.section}>Báo cáo tin vi phạm</Text>
              <TextInput
                accessibilityLabel="Lý do báo cáo"
                value={report}
                onChangeText={setReport}
                multiline
                maxLength={2000}
                style={{
                  padding: 12,
                  minHeight: 70,
                  borderWidth: 1,
                  borderColor: '#D5E0ED',
                  color: '#17243B',
                }}
              />
              <PrimaryButton
                title="Gửi báo cáo"
                tone="ghost"
                disabled={busy || report.trim().length < 5}
                onPress={() =>
                  void act(() =>
                    request('/reports', 'POST', {
                      roomId: item.roomId,
                      listingId: item.id,
                      reason: report.trim(),
                    }),
                  )
                }
              />
            </Card>
          </>
        )}
      {(!store.currentUser ||
        ['tenant', 'viewer'].includes(store.currentUser.role)) && (
        <PrimaryButton
          title="Nhờ chủ trọ gọi lại"
          disabled={busy}
          tone="ghost"
          onPress={() => {
            if (!signedIn()) return;
            actionAlert(
              'Gửi thông tin liên hệ?',
              'Chủ trọ sẽ nhận họ tên và ' + (store.currentUser?.phone ? 'số điện thoại ' + store.currentUser.phone : 'thông tin liên hệ') + ' của bạn.',
              [
                { text: 'Hủy', style: 'cancel' },
                {
                  text: 'Gửi',
                  onPress: () =>
                    void act(() =>
                      request('/v1/listings/' + item.id + '/contact', 'POST', {
                        sharePhone: true,
                      }),
                    ),
                },
              ],
            );
          }}
        />
      )}
      <PublicReviews key={item.roomId} roomId={item.roomId} />
      <View style={{ height: 20 }} />
    </ScrollView>
  );
}
