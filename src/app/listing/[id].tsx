import {
  useEffect,
  useState } from 'react';
import {
  Alert,
  Image,
  Linking,
  ScrollView,
  View,
  } from 'react-native';
import { router,
  useLocalSearchParams } from 'expo-router';
import { Text,
  TextInput,
} from '@/components/Themed';
import { Card, PrimaryButton } from '@/components/ui';
import { hub } from '@/components/RoomHub';
import { useRental } from '@/context/RentalContext';
import { request, roomImageSource } from '@/lib/backend';
import type { Listing } from '@/lib/marketplace';
import { formatVnd } from '@/lib/format';
import { RoomIllustration } from '@/components/RoomIllustration';
import { PublicReviews } from '@/components/RentalReviews';

export default function ListingDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const store = useRental();
  const [item, setItem] = useState<Listing | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [report, setReport] = useState('');
  useEffect(() => {
    let active = true;
    void request<Listing>('/v1/public/listings/' + id)
      .then((value) => {
        if (active) setItem(value);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [id]);
  function signedIn() {
    if (store.currentUser) return true;
    router.push({
      pathname: '/auth/login',
      params: { returnTo: '/listing/' + id },
    } as never);
    return false;
  }
  async function act(fn: () => Promise<unknown>) {
    if (!signedIn() || busy) return;
    setBusy(true);
    try {
      await fn();
      Alert.alert('Đã lưu', 'Yêu cầu của bạn đã được ghi nhận.');
    } catch (e) {
      Alert.alert(
        'Chưa thực hiện được',
        e instanceof Error ? e.message : 'Hãy thử lại.',
      );
    } finally {
      setBusy(false);
    }
  }
  if (!item || item.id !== id)
    return <Text style={{ padding: 24 }}>{error || 'Đang tải tin đăng…'}</Text>;
  const owner = item.room?.property.owner;
  return (
    <ScrollView contentContainerStyle={hub.page}>
      {!item.images.length && <RoomIllustration type={item.room?.type} />}
      <ScrollView horizontal>
        {item.images.map((uri) => (
          <Image
            key={uri}
            source={roomImageSource(uri)}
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
      <Text>{item.description}</Text>
      <Text>{item.amenities.join(' · ')}</Text>
      {owner && (
        <Card>
          <Text style={hub.section}>{owner.landlordProfile.displayName}</Text>
          <Text>{owner.landlordProfile.bio}</Text>
          <PrimaryButton
            title="Xem thông tin chủ trọ"
            tone="ghost"
            onPress={() =>
              router.push({
                pathname: '/landlord/[id]',
                params: { id: owner.id },
              } as never)
            }
          />
          {owner.landlordProfile.publicPhone && (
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
                  ).catch(() => Alert.alert('Không thể mở cuộc gọi'));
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
                router.push({ pathname: '/inquiry-request', params: { roomId: item.roomId, listingId: item.id, title: item.title } } as never);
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
            Alert.alert(
              'Gửi thông tin liên hệ?',
              `Chủ trọ sẽ nhận tên và số điện thoại ${store.currentUser?.phone} của bạn.`,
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
