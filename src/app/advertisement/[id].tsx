import { useEffect, useState } from 'react';
import { Image, Pressable, ScrollView, View } from 'react-native';
import { useIsFocused, useLocalSearchParams } from 'expo-router';
import { PublicPropertyProfile } from '@/components/PublicPropertyProfile';
import { Text, TextInput } from '@/components/Themed';
import { Card, FieldLabel, PrimaryButton } from '@/components/ui';
import { hub } from '@/components/RoomHub';
import { BackendError, request, roomImageSource } from '@/lib/backend';
import { campaignLocalTime, type PublicPropertyAdvertisement } from '@/lib/campaigns';
import { useSaveAction } from '@/hooks/useSaveAction';
import { useRental } from '@/context/RentalContext';

type ResidentAdvertisement = PublicPropertyAdvertisement & {
  image: string | null;
  acceptsContacts: boolean;
  rooms: { id: string; code: string; propertyName: string; ownTenancyId: string; members: { id: string; name: string }[] }[];
  campaign: PublicPropertyAdvertisement['campaign'] & { startsAt: string };
};

export default function AdvertisementScreen() {
  const { id, resident } = useLocalSearchParams<{ id: string; resident?: string }>();
  const { currentUser } = useRental();
  return resident === '1'
    ? <ResidentAdvertisementContent key={id + ':' + currentUser?.id} id={id} />
    : <AdvertisementContent key={id} id={id} />;
}

function ResidentAdvertisementContent({ id }: { id: string }) {
  const focused = useIsFocused();
  const [ad, setAd] = useState<ResidentAdvertisement>();
  const [problem, setProblem] = useState('');
  const [problemLoading, setProblemLoading] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [selectedRoom, setRoom] = useState('');
  const [selectedMember, setMember] = useState('');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [consent, setConsent] = useState(false);
  const [message, setMessage] = useState('');
  const { save, saving } = useSaveAction(setProblem);
  const campaignPath = '/v1/me/advertisements/' + encodeURIComponent(id);

  useEffect(() => {
    if (!id || !focused) return;
    let active = true;
    void request<ResidentAdvertisement>(campaignPath).then(data => {
      if (active) { setAd(data); setProblemLoading(''); }
    }).catch((cause: unknown) => {
      if (!active) return;
      setAd(undefined);
      setProblemLoading(cause instanceof Error ? cause.message : 'Chưa tải được chương trình.');
    });
    return () => { active = false; };
  }, [id, focused, campaignPath, attempt]);

  if (!ad) return <View style={hub.page}>
    <Text accessibilityRole={problemLoading ? 'alert' : undefined}>{problemLoading || 'Đang tải chương trình…'}</Text>
    {!!problemLoading && <PrimaryButton title="Thử lại" onPress={() => { setProblemLoading(''); setAttempt(value => value + 1); }} />}
  </View>;

  const room = ad.rooms.find(item => item.id === selectedRoom) ?? ad.rooms[0];
  const member = room?.members.find(item => item.id === selectedMember) ?? room?.members.find(item => item.id === room.ownTenancyId);
  function submit() {
    setMessage('');
    void save(async () => {
      if (!ad || !room || !member || !consent) throw new Error('Hãy chọn thành viên và xác nhận đồng ý chia sẻ liên hệ.');
      if (fullName.trim().length < 2 || !/^(?:0|\+84|0084)[\d .-]{8,15}$/.test(phone.trim())) {
        throw new Error('Nhập họ tên và số điện thoại hợp lệ của người được giới thiệu.');
      }
      const result = await request<{ alreadySent: boolean }>(campaignPath + '/contact', 'POST', {
        roomId: room.id, tenancyId: member.id, approvedVersion: ad.campaign.approvedVersion,
        fullName: fullName.trim(), phone: phone.trim(), consent,
      });
      setMessage(result.alreadySent ? 'Thông tin liên hệ này đã được gửi trước đó.' : 'Đã gửi thông tin giới thiệu cho chủ trọ.');
      setFullName(''); setPhone(''); setConsent(false);
    });
  }
  return <ScrollView contentContainerStyle={hub.page} keyboardShouldPersistTaps="handled">
    <Card>
      <Text accessibilityRole="header" style={hub.title}>{ad.campaign.title}</Text>
      {ad.image ? <Image source={roomImageSource(ad.image)} style={{ width: '100%', height: 170, borderRadius: 8 }} />
        : <View style={{ padding: 12, backgroundColor: '#EAF3FD' }}><Text style={hub.section}>{ad.property.name}</Text></View>}
      <Text>{ad.campaign.description}</Text>
      <Text>Bắt đầu · {campaignLocalTime(ad.campaign.startsAt)}</Text>
      <Text>Kết thúc · {campaignLocalTime(ad.campaign.endsAt)}</Text>
      <Text style={hub.section}>Điều kiện và quyền lợi</Text>
      <Text>{ad.campaign.conditions || 'Vui lòng liên hệ chủ trọ để biết điều kiện và quyền lợi của chương trình.'}</Text>
    </Card>
    {ad.acceptsContacts && room && <Card>
      <Text style={hub.section}>Giới thiệu người thuê</Text>
      {ad.rooms.length > 1 && <>
        <FieldLabel>Phòng đang thuê</FieldLabel>
        {ad.rooms.map(item => <PrimaryButton title={item.propertyName + ' · Phòng ' + item.code} key={item.id}
          tone={item.id === room.id ? 'primary' : 'ghost'} disabled={saving}
          onPress={() => { setRoom(item.id); setMember(''); }} />)}
      </>}
      <FieldLabel>Thành viên giới thiệu</FieldLabel>
      {room.members.map(item => <PrimaryButton title={item.name + (item.id === room.ownTenancyId ? ' (Bạn)' : '')}
        key={item.id} tone={item.id === member?.id ? 'primary' : 'ghost'} disabled={saving} onPress={() => setMember(item.id)} />)}
      <FieldLabel>Họ và tên người được giới thiệu</FieldLabel>
      <TextInput accessibilityLabel="Họ và tên người được giới thiệu" value={fullName} onChangeText={setFullName} editable={!saving} maxLength={100} />
      <FieldLabel>Số điện thoại người được giới thiệu</FieldLabel>
      <TextInput accessibilityLabel="Số điện thoại người được giới thiệu" value={phone} onChangeText={setPhone}
        keyboardType="phone-pad" editable={!saving} maxLength={24} />
      <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: consent }} disabled={saving}
        onPress={() => setConsent(value => !value)} style={{ paddingVertical: 8, minHeight: 44 }}>
        <Text>{consent ? '☑' : '☐'} Người được giới thiệu đã đồng ý chia sẻ tên và số điện thoại với chủ trọ.</Text>
      </Pressable>
      {!!problem && <Text accessibilityRole="alert">{problem}</Text>}
      {!!message && <Text accessibilityRole="alert">{message}</Text>}
      <PrimaryButton title={saving ? 'Đang gửi…' : 'Gửi thông tin giới thiệu'} disabled={saving || !consent || !member} onPress={submit} />
    </Card>}
  </ScrollView>;
}

function AdvertisementContent({ id }: { id: string }) {
  const focused = useIsFocused();
  const [ad, setAd] = useState<PublicPropertyAdvertisement>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!id || !focused) return;
    let active = true;
    void request<PublicPropertyAdvertisement>('/v1/public/advertisements/' + encodeURIComponent(id)).then(data => {
      if (!active) return;
      setAd(data);
      setError('');
    }).catch((cause: unknown) => {
      if (!active) return;
      setAd(undefined);
      setError(cause instanceof BackendError && cause.status === 404 ? 'Quảng cáo đã ngừng hiển thị.'
        : 'Chưa tải được thông tin khu trọ. Vui lòng thử lại.');
    });
    return () => { active = false; };
  }, [id, focused, attempt]);

  if (!ad) return <View style={hub.page}>
    <Text accessibilityRole={error || !id ? 'alert' : undefined}>
      {!id ? 'Không tìm thấy quảng cáo.' : error || 'Đang tải thông tin khu trọ…'}
    </Text>
    {!!error && <PrimaryButton title="Thử lại" onPress={() => { setError(''); setAttempt(value => value + 1); }} />}
  </View>;

  return <PublicPropertyProfile property={ad.property} introduction={
    <View style={{ gap: 8 }}>
      <Text accessibilityRole="header" style={hub.title}>{ad.campaign.title}</Text>
      <Text>{ad.campaign.description}</Text>
      {!!ad.campaign.conditions && <Text>{ad.campaign.conditions}</Text>}
    </View>
  } />;
}
