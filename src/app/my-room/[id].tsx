import { useCallback, useState, type ComponentProps } from 'react';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { Image, Linking, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Text, TextInput } from '@/components/Themed';
import { Card, FieldLabel, PrimaryButton } from '@/components/ui';
import { useRental } from '@/context/RentalContext';
import { ContractSigningLink } from '@/components/ContractSigningPanel';
import { TenancySigningPanel } from '@/components/TenancySigningPanel';
import { TenantHousehold } from '@/components/TenantHousehold';
import { TenantDepartureRequest } from '@/components/TenantDepartureRequest';
import { ContractReview, PublicReviews, TenancyReview } from '@/components/RentalReviews';
import { useBackendFeatures } from '@/components/FeatureAccess';
import { useSaveAction } from '@/hooks/useSaveAction';
import { list, request, roomImageSource, roomNumbers } from '@/lib/backend';
import { formatDate, formatVnd } from '@/lib/format';
import { actionAlert } from '@/lib/action-feedback';
import type { ContractDetail, Room } from '@/lib/types';

type Stay = {
  startedAt: string; endedAt: string | null;
  room: { id: string; property: { name: string; address: string;
    owner?: { landlordProfile: { displayName: string; publicPhone: string | null } | null } } };
};
type Rental = { room: Room; stay: Stay; contracts?: ContractDetail[] };
const services = [
  ['contract', 'Hợp đồng', 'doc.text', 'description'],
  ['invoice', 'Hóa đơn', 'receipt', 'receipt_long'],
  ['repair', 'Sửa chữa', 'wrench', 'build'],
  ['members', 'Thành viên', 'person.2', 'group'],
  ['review', 'Đánh giá', 'star', 'star'],
  ['contact', 'Liên hệ chủ trọ', 'phone', 'phone'],
  ['history', 'Lịch sử yêu cầu', 'clock', 'history'],
  ['departure', 'Báo chuyển đi', 'door.left.hand.open', 'exit_to_app'],
] as const;
type Section = typeof services[number][0];

export default function MyRoomScreen() {
  const { id, service } = useLocalSearchParams<{ id: string; service?: string }>();
  const { currentUser } = useRental();
  if (currentUser?.role !== 'tenant' || !id) return <Text style={styles.page}>Mục này dành cho người đang thuê phòng.</Text>;
  return <MyRoom key={currentUser.id + ':' + id + ':' + (service ?? '')} id={id} actorId={currentUser.id} initialSection={service === 'repair' ? 'repair' : 'contract'} />;
}

function MyRoom({ id, actorId, initialSection }: { id: string; actorId: string; initialSection: Section }) {
  const store = useRental();
  const features = useBackendFeatures();
  const rentalMode = features?.roomRentalBilling !== false;
  const [selectedSection, setSection] = useState<Section>(initialSection);
  const section = rentalMode && selectedSection === 'contract' ? 'invoice' : selectedSection;
  const [photoIndex, setPhotoIndex] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<{ key: string; data?: Rental; error?: string }>();
  const loadKey = id + ':' + attempt;
  const result = loaded?.key === loadKey ? loaded : undefined;
  useFocusEffect(useCallback(() => {
    let active = true;
    setLoaded(undefined);
    void list<Stay>('/v1/tenancies/me').then(async stays => {
      const stay = stays.find(row => !row.endedAt && row.room.id === id && Date.parse(row.startedAt) <= Date.now());
      if (!stay) return { error: 'Không tìm thấy quyền lưu trú đang hiệu lực ở phòng này.' };
      const [room, contracts] = await Promise.all([
        request<Room>('/rooms/' + encodeURIComponent(id)),
        rentalMode ? Promise.resolve([]) : list<ContractDetail>('/contracts?details=1').catch(() => undefined),
      ]);
      return { data: { room: roomNumbers(room), stay, contracts } };
    }).then(value => { if (active) setLoaded({ key: loadKey, ...value }); }, () => {
      if (active) setLoaded({ key: loadKey, error: 'Chưa tải được phòng đang thuê. Hãy kiểm tra kết nối.' });
    });
    return () => { active = false; };
  }, [id, loadKey, rentalMode]));

  if (!result?.data) return <View style={styles.page}>
    <Text accessibilityRole={result?.error ? 'alert' : undefined}>{result?.error ?? 'Đang xác minh phòng đang thuê…'}</Text>
    {result?.error && <PrimaryButton title="Thử lại" onPress={() => setAttempt(n => n + 1)} />}
  </View>;

  const { room, stay, contracts } = result.data;
  const tenantId = store.currentUser?.tenantId ?? store.currentTenantId;
  const own = contracts?.filter(item => item.roomId === room.id && (!tenantId || item.tenantId === tenantId)) ?? [];
  const current = own.find(item => item.active);
  const ended = own.filter(item => !item.active && !!item.endDate);
  const property = stay.room.property;
  const landlord = property.owner?.landlordProfile;
  const phone = landlord?.publicPhone?.replace(/[^\d+]/g, '');
  const images = room.images ?? [];
  const photo = images[photoIndex] ?? images[0];
  const showContract = (contract: ContractDetail) => router.navigate({ pathname: '/contract/[id]', params: { id: contract.id } });

  return <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
    <Card>
      <Text style={styles.title}>Phòng {room.code}</Text>
      <Text>{property.name} · {property.address}</Text>
      <Text>Đang ở {room.currentOccupantsCount}/{room.maxOccupants} người · Từ {formatDate(stay.startedAt)}</Text>
    </Card>
    <Text accessibilityRole="header" style={styles.heading}>Dịch vụ phòng trọ</Text>
    <View style={styles.grid}>
      {services.filter(([key]) => !rentalMode || key !== 'contract').map(([key, label, ios, android]) => <Pressable key={key} accessibilityRole="button"
        accessibilityState={{ selected: key === section }} onPress={() => setSection(key)}
        style={[styles.tile, key === section && styles.selected]}>
        <SymbolView name={{ ios, android, web: android } as ComponentProps<typeof SymbolView>['name']}
          tintColor="#0866D9" size={24} />
        <Text style={styles.tileLabel}>{label}</Text>
      </Pressable>)}
    </View>
    {section === 'contract' && <Card>
      <Text style={styles.heading}>Hợp đồng của phòng</Text>
      {features?.tenancySigning && <TenancySigningPanel roomId={room.id} />}
      {!contracts ? <><Text>Chưa tải được hợp đồng.</Text><PrimaryButton title="Tải lại" tone="ghost" onPress={() => setAttempt(n => n + 1)} /></>
        : !own.length ? (!features?.tenancySigning && <Text>Bạn đang lưu trú tại phòng này. Hiện chưa có hồ sơ xác định bạn là bên ký hợp đồng.</Text>)
        : own.map(row => <View key={row.id} style={styles.block}>
          <Text>{row.activation?.message ?? (row.active ? 'Đang hiệu lực' : 'Đã kết thúc')} · Từ {formatDate(row.startDate)}{row.endDate ? ' đến ' + formatDate(row.endDate) : ''}</Text>
          <PrimaryButton title="Xem chi tiết hợp đồng" tone="ghost" onPress={() => showContract(row)} />
          {row.active && row.versioned && <Text>Xem đề nghị gia hạn và bàn giao trong chi tiết hợp đồng.</Text>}
          <ContractSigningLink contractId={row.id} actorId={actorId} tenant interactive={row.active && !features?.tenancySigning} />
        </View>)}
    </Card>}
    {section === 'invoice' && <Card>
      <Text style={styles.heading}>Hóa đơn phòng {room.code}</Text>
      <Text>Xem tiền phòng, điện, nước, dịch vụ và trạng thái thanh toán của bạn.</Text>
      <PrimaryButton title="Xem hóa đơn của phòng" onPress={() => router.navigate({ pathname: '/invoices', params: { roomId: room.id } })} />
    </Card>}
    {section === 'repair' && <RoomRepairs roomId={room.id} />}
    {section === 'members' && <TenantHousehold roomId={room.id} />}
    {section === 'review' && <Card>
      {features?.tenancyReviews ? <TenancyReview roomId={room.id} />
        : current ? <ContractReview key={current.id} contractId={current.id} eager />
        : <Text>Đánh giá theo lượt lưu trú chưa được bật trên máy chủ.</Text>}
      <PublicReviews roomId={room.id} resident />
      {!!ended.length && ended.map(row => <View key={row.id} style={styles.block}>
        <Text>Hợp đồng kết thúc {formatDate(row.endDate!)}</Text>
        <ContractReview contractId={row.id} />
      </View>)}
    </Card>}
    {section === 'contact' && <Card>
      <Text style={styles.heading}>{landlord?.displayName || 'Liên hệ chủ trọ'}</Text>
      {phone ? <PrimaryButton title={'Gọi ' + landlord?.publicPhone} onPress={() => void Linking.openURL('tel:' + phone)
        .catch(() => actionAlert('Chưa mở được cuộc gọi'))} /> : <Text>Chủ trọ chưa công khai số điện thoại liên hệ.</Text>}
    </Card>}
    {section === 'history' && <Card>
      <Text style={styles.heading}>Lịch sử yêu cầu</Text>
      <PrimaryButton title="Lịch sử sửa chữa của phòng" tone="ghost"
        onPress={() => router.push({ pathname: '/repairs', params: { roomId: room.id } })} />
      <PrimaryButton title="Theo dõi yêu cầu thuê" tone="ghost" onPress={() => router.push('/requests')} />
      <PrimaryButton title="Xem lịch hẹn xem phòng" tone="ghost" onPress={() => router.push('/viewings')} />
      <PrimaryButton title="Theo dõi báo chuyển đi" tone="ghost" onPress={() => setSection('departure')} />
    </Card>}
    {section === 'departure' && <TenantDepartureRequest room={room} tenantId={tenantId} />}
    <Card>
      <Text style={styles.heading}>Thông tin phòng</Text>
      {photo && <Image source={roomImageSource(photo)} style={styles.photo} accessibilityLabel="Ảnh phòng đang thuê" />}
      {images.length > 1 && <ScrollView horizontal contentContainerStyle={styles.thumbnails}>
        {images.map((image, index) => <Pressable key={index} accessibilityRole="button"
          accessibilityLabel={'Xem ảnh phòng ' + (index + 1)} accessibilityState={{ selected: image === photo }}
          onPress={() => setPhotoIndex(index)}><Image source={roomImageSource(image)} style={styles.thumbnail} /></Pressable>)}
      </ScrollView>}
      <Text>{room.area} m² · Tầng {room.floor} · {formatVnd(room.price)}/tháng</Text>
      <Text>Điện {formatVnd(room.electricityRate)}/kWh · Nước {formatVnd(room.waterRate)}/m³</Text>
      {!!room.description && <Text>{room.description}</Text>}
      {!!room.amenities?.length && <Text>{room.amenities.join(' · ')}</Text>}
    </Card>
  </ScrollView>;
}

function RoomRepairs({ roomId }: { roomId: string }) {
  const store = useRental();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [details, setDetails] = useState('');
  const [message, setMessage] = useState('');
  const { saving, save } = useSaveAction(setMessage);
  const description = [title.trim(), details.trim()].join('\n\n');
  function send() {
    if (!title.trim() || !details.trim()) return;
    setMessage('');
    void save(async () => {
      await store.addRepairRequest({ roomId, description });
      setTitle(''); setDetails(''); setOpen(false); setMessage('Đã gửi yêu cầu cho chủ trọ.');
    });
  }
  return <Card>
    <Text style={styles.heading}>Yêu cầu sửa chữa</Text>
    {!open && <PrimaryButton title="Tạo yêu cầu sửa chữa" onPress={() => { setMessage(''); setOpen(true); }} />}
    {open && <>
      <FieldLabel>Tiêu đề</FieldLabel>
      <TextInput accessibilityLabel="Tiêu đề yêu cầu sửa chữa" style={styles.input} value={title} onChangeText={setTitle} editable={!saving} maxLength={120} />
      <FieldLabel>Mô tả sự cố</FieldLabel>
      <TextInput accessibilityLabel="Mô tả sự cố" style={styles.input} value={details} onChangeText={setDetails} editable={!saving} maxLength={4800} multiline />
      <PrimaryButton title={saving ? 'Đang gửi…' : 'Gửi yêu cầu'} disabled={saving || !title.trim() || !details.trim()} onPress={send} />
    </>}
    {!!message && <Text accessibilityLiveRegion="polite">{message}</Text>}
    <PrimaryButton title="Xem lịch sử sửa chữa" tone="ghost"
      onPress={() => router.push({ pathname: '/repairs', params: { roomId } })} />
  </Card>;
}

const styles = StyleSheet.create({
  page: { padding: 16, gap: 14, maxWidth: 700, width: '100%', alignSelf: 'center', paddingBottom: 36 },
  title: { fontSize: 24, fontWeight: '800' },
  heading: { fontSize: 18, fontWeight: '800' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 8 },
  tile: { width: '48.7%', borderRadius: 14, padding: 12, minHeight: 80, justifyContent: 'center', gap: 6, backgroundColor: '#F1F7FF' },
  selected: { backgroundColor: '#DDEEFF', borderWidth: 1, borderColor: '#0866D9' },
  tileLabel: { fontSize: 14, color: '#123A68', fontWeight: '700' },
  block: { gap: 8, paddingVertical: 8 },
  photo: { width: '100%', height: 180, borderRadius: 10 },
  thumbnails: { gap: 8 },
  thumbnail: { width: 62, height: 48, borderRadius: 6 },
  input: { borderWidth: 1, borderColor: '#BCCDE0', borderRadius: 10, minHeight: 44, padding: 10 },
});
