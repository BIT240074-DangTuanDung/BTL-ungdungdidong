import { actionAlert } from '@/lib/action-feedback';
import { ContractSigningLink } from '@/components/ContractSigningPanel';
import {
  roomImageSource,
  roomNumbers,
  backendUrl,
  request } from '@/lib/backend';
import { router, Stack,
  useLocalSearchParams } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useEffect, useState,
  type ComponentProps } from 'react';
import { Image,
  Linking,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ImageGalleryEditor } from '@/components/ImageGalleryEditor';
import { Text,
  View,
  useThemeColor,
  TextInput,
} from '@/components/Themed';
import { Card, PrimaryButton } from '@/components/ui';
import { useRental } from '@/context/RentalContext';
import { backOrReplace } from '@/lib/navigation';
import { useUnsavedChanges } from '@/hooks/useUnsavedChanges';
import { formatDate, formatVnd } from '@/lib/format';
import { getRoomPhoto } from '@/lib/room-photos';
import { RoomInvitations } from '@/components/RoomInvitations';
import { ActionFeedback } from '@/components/ActionFeedback';
import { useBackendFeatures } from '@/components/FeatureAccess';
import { ContractReview, PublicReviews } from '@/components/RentalReviews';
import { marketplaceEnabled } from '@/lib/marketplace';
import type { Room } from '@/lib/types';

const BLUE = '#0866D9';

function amenitySymbol(amenity: string): ComponentProps<typeof SymbolView>['name'] {
  const normalized = amenity.toLowerCase();
  if (normalized.includes('wifi')) return { ios: 'wifi', android: 'wifi', web: 'wifi' };
  if (normalized.includes('máy lạnh')) return { ios: 'snowflake', android: 'ac_unit', web: 'ac_unit' };
  return { ios: 'checkmark.circle', android: 'check_circle', web: 'check_circle' };
}

export default function RoomDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const store = useRental();
  const features = useBackendFeatures();
  const cachedRoom = store.roomById(id);
  const accountId = store.currentUser?.id;
  const returnToRooms = () => backOrReplace(store.currentUser?.role === 'host' ? '/rooms' : '/(tabs)');
  const [fetched, setFetched] = useState<{ key: string; room?: Room; error?: string }>();
  const [attempt, setAttempt] = useState(0);
  const roomKey = JSON.stringify([id, accountId, attempt]);
  const fallback = fetched?.key === roomKey ? fetched : undefined;
  const room = cachedRoom ?? fallback?.room;
  const muted = useThemeColor({}, 'muted');
  const card = useThemeColor({}, 'card');
  const border = useThemeColor({}, 'border');
  const text = useThemeColor({}, 'text');
  const [actionBusy, setActionBusy] = useState(false);
  const [occupants, setOccupants] = useState<string | null>(null);
  const [showRepairForm, setShowRepairForm] = useState(false);
  const [repairDesc, setRepairDesc] = useState('');
  const [activeImageIndex, setActiveImageIndex] = useState(0);
  useUnsavedChanges(occupants !== null || (showRepairForm && !!repairDesc), actionBusy);

  useEffect(() => {
    if (!backendUrl || !accountId || !id || cachedRoom) return;
    let active = true;
    void request<Room>('/rooms/' + encodeURIComponent(id)).then(data => {
      if (active) setFetched({ key: roomKey, room: roomNumbers(data) });
    }).catch(error => {
      if (active) setFetched({ key: roomKey, error: error instanceof Error ? error.message : 'Chưa tải được chi tiết phòng.' });
    });
    return () => { active = false; };
  }, [accountId, cachedRoom, id, roomKey]);

  if (!room) {
    return (
      <View style={styles.container}>
        <Text accessibilityRole={fallback?.error ? 'alert' : undefined}>
          {fallback?.error ?? (backendUrl && accountId && id ? 'Đang tải chi tiết phòng…' : 'Không tìm thấy phòng.')}
        </Text>
        {fallback?.error ? <PrimaryButton title="Thử lại" onPress={() => setAttempt(value => value + 1)} /> : null}
      </View>
    );
  }

  const rentalMode = features?.roomRentalBilling === true;
  const contract = rentalMode ? undefined : store.activeContractForRoom(room.id);
  const tenant = contract ? store.tenantById(contract.tenantId) : undefined;

  const { userRole, currentTenantId, currentUser } = store;
  const isHost = userRole === 'host' && currentUser?.role === 'host';
  const isTenant = userRole === 'tenant';
  const isMyRoom = isTenant && contract?.tenantId === currentTenantId;
  const canSeeTenantInfo = isHost;
  const isFavorite = store.currentUser?.favorites?.includes(room.id);

  const handleConfirmRental = async () => {
    if (!currentUser) {
      router.push({ pathname: '/inquiry-request', params: { roomId: room.id, ...(room.listingId ? { listingId: room.listingId } : {}), title: `Phòng ${room.code}` } } as never);
      return;
    }
    if (!['tenant', 'viewer'].includes(currentUser.role)) {
      actionAlert('Không thể gửi yêu cầu', 'Chỉ tài khoản người thuê hoặc người xem mới gửi yêu cầu thuê phòng.');
      return;
    }
    if (backendUrl) {
      router.push({ pathname: '/inquiry-request', params: { roomId: room.id, ...(room.listingId ? { listingId: room.listingId } : {}), title: `Phòng ${room.code}` } } as never);
      return;
    }
    if (store.inquiries.some(i => i.userId === currentUser.id && i.roomId === room.id && ['new','contacted','accepted'].includes(i.status))) {
      actionAlert('Đã gửi yêu cầu', 'Bạn có thể theo dõi trong mục Yêu cầu thuê.'); return;
    }
    setActionBusy(true);
    try {
      await store.addInquiry({roomId:room.id,name:currentUser.fullName,phone:currentUser.phone,message:'Tôi muốn nhắn tin hỏi thêm về phòng này.'});
      router.push('/requests');
    } catch (error) {
      actionAlert('Chưa gửi được yêu cầu', error instanceof Error ? error.message : 'Kiểm tra kết nối rồi thử lại.');
    } finally { setActionBusy(false); }
  };

  const handleUpdateOccupants = async () => {
    const occupied = room.status === "occupied";
    const limit = occupied ? room.maxOccupants : 100;
    const count = Number(occupants ?? (occupied ? room.currentOccupantsCount : room.maxOccupants));
    if (!Number.isInteger(count) || count < 1 || count > limit) {
      actionAlert('Lỗi', `Số người phải từ 1 đến ${limit}.`);
      return;
    }
    try { await store.updateRoom(room.id, occupied ? { currentOccupantsCount: count } : { maxOccupants: count }); actionAlert('Thành công', occupied ? 'Đã cập nhật số người đang ở' : 'Đã cập nhật sức chứa của phòng'); } catch(e) { actionAlert('Chưa lưu được', e instanceof Error?e.message:'Vui lòng thử lại.'); }
  };

  const propertyAddress = store.properties.find((item) => item.id === room.propertyId)?.address;
  const roomImages = room.images ?? [];
  const roomPhoto = getRoomPhoto(room);
  const roomFacts: { label: string; value: string; icon: ComponentProps<typeof SymbolView>['name'] }[] = [
    { label: 'Diện tích', value: `${room.area} m²`, icon: { ios: 'square.dashed', android: 'square_foot', web: 'square_foot' } },
    { label: 'Tầng', value: `${room.floor}`, icon: { ios: 'building.2', android: 'apartment', web: 'apartment' } },
    { label: 'Sức chứa', value: `${room.maxOccupants} người`, icon: { ios: 'person.2', android: 'group', web: 'group' } },
  ];
  return (
    <SafeAreaView style={styles.screenRoot} edges={['bottom']}>
      <Stack.Screen options={{ headerRight: () => <View style={styles.navActions}>
          <Pressable accessibilityRole="button" accessibilityLabel="Chia sẻ phòng" onPress={() => Share.share({ message: `Phòng ${room.code} tại ${propertyAddress ?? 'khu trọ'} · ${formatVnd(room.price)}/tháng` })} style={styles.navButton}>
            <SymbolView name={{ ios: 'square.and.arrow.up', android: 'share', web: 'share' }} tintColor="#26364C" size={19} />
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel={isFavorite ? 'Bỏ lưu phòng' : 'Lưu phòng'} onPress={() => store.currentUser ? void store.toggleFavorite(room.id).catch(e => actionAlert('Chưa lưu được', e instanceof Error ? e.message : 'Vui lòng thử lại.')) : router.push('/auth/login')} style={styles.navButton}>
            <SymbolView name={{ ios: isFavorite ? 'heart.fill' : 'heart', android: isFavorite ? 'favorite' : 'favorite_border', web: isFavorite ? 'favorite' : 'favorite_border' }} tintColor={isFavorite ? '#EF476F' : '#26364C'} size={20} />
          </Pressable>
        </View> }} />

      <ScrollView contentContainerStyle={styles.detailContent} showsVerticalScrollIndicator={false}>
        <ActionFeedback roomId={room.id} />
        {isMyRoom && backendUrl && <PrimaryButton title="Mở phòng trọ của tôi"
          onPress={() => router.navigate({ pathname: '/my-room/[id]', params: { id: room.id } })} />}
        <View style={styles.photoStage}>
          {roomImages[activeImageIndex] ? (
            <Image source={roomImageSource(roomImages[activeImageIndex])} style={styles.heroPhoto} resizeMode="cover" />
          ) : roomPhoto ? (
            <Image source={roomPhoto.source} style={styles.heroPhoto} resizeMode="cover" />
          ) : (
            <View style={styles.photoEmpty}>
              <SymbolView name={{ ios: 'bed.double', android: 'bed', web: 'bed' }} tintColor="#8FB3D7" size={52} />
              <Text style={styles.photoEmptyText}>Chủ trọ chưa thêm ảnh phòng</Text>
            </View>
          )}
          <View style={styles.photoCount}><Text style={styles.photoCountText}>{roomImages.length ? `${activeImageIndex + 1}/${roomImages.length}` : roomPhoto ? 'Ảnh minh họa' : 'Chưa có ảnh'}</Text></View>
        </View>

        {!!roomImages.length && <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.thumbRail}>
          {roomImages.map((uri, index) => <Pressable key={`${room.id}-${index}`} onPress={() => setActiveImageIndex(index)}>
            <Image source={roomImageSource(uri)} style={[styles.thumbnail, index === activeImageIndex && styles.activeThumbnail]} resizeMode="cover" />
          </Pressable>)}
        </ScrollView>}
        {isHost && <View style={styles.editorWrap}><PrimaryButton title="Sửa thông tin phòng" onPress={() => router.push({ pathname: '/room/new', params: { editId: room.id } })} /><ImageGalleryEditor roomId={room.id} images={roomImages} onChange={async (images) => { setActiveImageIndex(0); await store.updateRoom(room.id, { images }); }} /></View>}

        <View style={styles.titleBlock}>
          <View style={styles.roomTypeTag}><Text style={styles.roomTypeText}>{room.type === 'premium' ? 'CAO CẤP' : 'PHÒNG TRỌ'}</Text></View>
          <Text style={styles.listingTitle}>Phòng {room.code} · {room.type === 'premium' ? 'cao cấp' : 'tiện nghi'}</Text>
          <Text style={styles.listingPrice}>{formatVnd(room.price)}<Text style={styles.priceUnit}> / tháng</Text></Text>
          <Text style={styles.addressText}>⌖  {propertyAddress ?? 'Địa chỉ đang cập nhật'}</Text>
        </View>

        <View style={styles.factsRow}>
          {roomFacts.map((fact) => (
            <View key={fact.label} style={styles.factCard}>
              <SymbolView name={fact.icon} tintColor={BLUE} size={20} />
              <Text style={styles.factValue}>{fact.value}</Text><Text style={styles.factLabel}>{fact.label}</Text>
            </View>
          ))}
        </View>

        <View style={styles.sectionBlock}>
          <Text style={styles.section}>Mô tả</Text>
          <Text style={styles.description}>{room.description || 'Chủ trọ chưa cập nhật mô tả cho phòng này.'}</Text>
        </View>
        <View style={styles.sectionBlock}>
          <Text style={styles.section}>Tiện nghi</Text>
          <View style={styles.amenityGrid}>{(room.amenities.length ? room.amenities : ['Chưa cập nhật']).map((amenity) => <View key={amenity} style={styles.amenityChip}><SymbolView name={amenitySymbol(amenity)} tintColor={BLUE} size={16} /><Text style={styles.amenityText}>{amenity}</Text></View>)}</View>
        </View>
        <RoomCommunity roomId={room.id} publicView={!isHost && !isMyRoom && room.listed && room.status === 'vacant' && (!marketplaceEnabled || !!room.listingId)}
          endedContractId={rentalMode ? undefined : store.contracts.find(item => item.roomId === room.id && item.tenantId === currentTenantId && !item.active && !!item.endDate)?.id} />
        <View style={styles.sectionBlock}>
          <Text style={styles.section}>Chi phí hàng tháng</Text>
          <View style={styles.feeRow}><Text style={styles.feeLabel}>Tiền thuê</Text><Text style={styles.feeValue}>{formatVnd(room.price)}</Text></View>
          <View style={styles.feeRow}><Text style={styles.feeLabel}>Tiền điện</Text><Text style={styles.feeValue}>{formatVnd(room.electricityRate)}/kWh</Text></View>
          <View style={styles.feeRow}><Text style={styles.feeLabel}>Tiền nước</Text><Text style={styles.feeValue}>{formatVnd(room.waterRate)}/m³</Text></View>
        </View>

      {isHost && backendUrl && <RoomInvitations key={room.id} room={room} refreshRoom={store.refresh} />}
      {isHost && (
        <Card>
          <Text style={styles.section}>{room.status === 'occupied' ? 'Số người đang ở' : 'Sức chứa tối đa (người)'}</Text>
          <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', marginTop: 8 }}>
            <TextInput
              value={occupants ?? String(room.status === 'occupied' ? room.currentOccupantsCount : room.maxOccupants)}
              onChangeText={setOccupants}
              keyboardType="number-pad"
              style={[styles.input, { flex: 1, marginBottom: 0, backgroundColor: card, borderColor: border, color: text }]}
            />
            <PrimaryButton title="Cập nhật" onPress={handleUpdateOccupants} />
          </View>
        </Card>
      )}

      {isMyRoom && !backendUrl && (
        <Card>
          <Text style={styles.section}>Yêu cầu sửa chữa</Text>
          {showRepairForm ? (
            <View style={{ gap: 8, backgroundColor: 'transparent' }}>
              <TextInput
                placeholder="Mô tả hỏng hóc..."
                placeholderTextColor={muted}
                multiline
                value={repairDesc}
                onChangeText={setRepairDesc}
                style={[styles.input, styles.area, { backgroundColor: card, borderColor: border, color: text }]}
              />
              <View style={{ flexDirection: 'row', gap: 8, backgroundColor: 'transparent' }}>
                <View style={{ flex: 1, backgroundColor: 'transparent' }}>
                  <PrimaryButton
                    title="Gửi yêu cầu"
                    onPress={() => {
                      if (!repairDesc.trim()) return;
                      void store.addRepairRequest({
                        roomId: room.id,
                        tenantId: store.currentTenantId!,
                        description: repairDesc.trim(),
                      }).then(() => {
                        setRepairDesc('');
                        setShowRepairForm(false);
                        actionAlert('Đã gửi', 'Chủ nhà đã nhận được yêu cầu sửa chữa.');
                      }).catch((error) => actionAlert('Chưa gửi được', error instanceof Error ? error.message : 'Vui lòng thử lại.'));
                    }}
                  />
                </View>
                <View style={{ flex: 1, backgroundColor: 'transparent' }}>
                  <PrimaryButton title="Huỷ" tone="ghost" onPress={() => setShowRepairForm(false)} />
                </View>
              </View>
            </View>
          ) : (
            <PrimaryButton title="Gửi yêu cầu mới" tone="ghost" onPress={() => setShowRepairForm(true)} />
          )}

          {store.repairRequests
            .filter((r) => r.roomId === room.id)
            .map((r) => (
              <View
                key={r.id}
                style={{
                  padding: 10,
                  borderRadius: 8,
                  backgroundColor: card,
                  borderWidth: 1,
                  borderColor: border,
                  marginTop: 8,
                }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', backgroundColor: 'transparent' }}>
                  <Text style={{ fontSize: 12, color: muted }}>{new Date(r.createdAt).toLocaleDateString()}</Text>
                  <Text
                    style={{
                      fontSize: 12,
                      fontWeight: '700',
                      color: r.status === 'completed' ? '#52c41a' : '#faad14',
                    }}>
                    {r.status === 'pending'
                      ? 'Chờ xử lý'
                      : r.status === 'in_progress'
                      ? 'Đang sửa'
                      : r.status === 'completed'
                      ? 'Đã xong'
                      : 'Đã huỷ'}
                  </Text>
                </View>
                <Text>{r.description}</Text>
              </View>
            ))}
        </Card>
      )}

      {rentalMode && isHost && room.status === 'occupied' ? <Card>
        <Text style={styles.section}>Thông tin thuê phòng</Text>
        <PrimaryButton title="Hồ sơ thuê phòng" tone="ghost" onPress={() => router.push({ pathname: '/rental/[id]', params: { id: room.id } })} />
        <PrimaryButton title="Tạo hóa đơn" onPress={() => router.push({ pathname: '/invoice/new', params: { roomId: room.id } })} />
      </Card> : tenant && contract ? (
        <Card>
          <Text style={styles.section}>Thông tin khách thuê</Text>
          {canSeeTenantInfo ? (
            <>
              <Text style={styles.strong}>{tenant.fullName}</Text>
              <Text>{tenant.phone}</Text>
              <Text style={{ color: muted }}>Từ {formatDate(contract.startDate)}</Text>
              <PrimaryButton title="Xem hợp đồng" tone="ghost"
                onPress={() => router.navigate({ pathname: '/contract/[id]', params: { id: contract.id } })} />
              {features?.contractSigning && <ContractSigningLink contractId={contract.id} actorId={store.currentUser?.id} tenant={isTenant} />}
              <PrimaryButton
                title="Xem khách thuê"
                tone="ghost"
                onPress={() => router.navigate({ pathname: '/tenant/[id]', params: { id: tenant.id } })}
              />
              <PrimaryButton
                title="Tạo hóa đơn"
                onPress={() => router.push({ pathname: '/invoice/new', params: { roomId: room.id } })}
              />
            </>
          ) : (
            <Text style={{ color: muted }}>Phòng đã được thuê.</Text>
          )}
        </Card>
      ) : isHost ? (
        <Card>
          <Text style={styles.section}>Cho thuê phòng này</Text>
          <>
              <PrimaryButton
                title="Quản lý tin đăng"
                tone="ghost"
                onPress={() => router.push('/landlord-listings')}
              />
              {room.status !== 'maintenance' ? (
                <PrimaryButton
                  title="Đánh dấu sửa chữa"
                  tone="ghost"
                  onPress={() => void store.setRoomStatus(room.id, 'maintenance', false).then(() => actionAlert('Đã cập nhật', 'Phòng đã chuyển sang trạng thái sửa chữa.')).catch(e => actionAlert('Chưa cập nhật được', e instanceof Error ? e.message : 'Vui lòng thử lại.'))}
                />
              ) : (
                <PrimaryButton title="Hoàn tất sửa chữa" tone="ghost" onPress={() => void store.setRoomStatus(room.id, 'vacant', false).then(() => actionAlert('Đã cập nhật', 'Phòng đã chuyển sang trạng thái trống.')).catch(e => actionAlert('Chưa cập nhật được', e instanceof Error ? e.message : 'Vui lòng thử lại.'))} />
              )}
          </>
        </Card>
      ) : null}

      {isHost && tenant ? (
        <PrimaryButton title="Gọi khách thuê" tone="ghost" onPress={() => Linking.openURL(`tel:${tenant.phone}`)} />
      ) : null}

      {isHost && (
        <PrimaryButton
          title="Xóa phòng"
          tone="danger"
          onPress={() =>
            actionAlert('Xóa phòng?', `Hành động này không thể hoàn tác. Phòng ${room.code} sẽ bị xóa vĩnh viễn.`, [
              { text: 'Hủy', style: 'cancel' },
              {
                text: 'Xóa',
                style: 'destructive',
                onPress: async () => {
                  try { await store.deleteRoom(room.id); returnToRooms(); } catch(e) { actionAlert('Chưa xóa được',e instanceof Error?e.message:'Vui lòng thử lại.'); }
                },
              },
            ])
          }
        />
      )}
      </ScrollView>
      {!isHost && currentUser?.role !== 'admin' && room.listed && room.status !== 'occupied' && (
        <View style={styles.bottomBar}>
          <Pressable accessibilityRole="button" disabled={actionBusy} onPress={() => void handleConfirmRental()} style={styles.messageButton}>
            <SymbolView name={{ ios: 'message', android: 'chat_bubble_outline', web: 'chat_bubble_outline' }} tintColor={BLUE} size={18} />
            <Text style={styles.messageButtonText}>{actionBusy ? 'Đang gửi…' : 'Gửi yêu cầu thuê'}</Text>
          </Pressable>
        </View>
      )}
    </SafeAreaView>
  );
}

function RoomCommunity({ roomId, endedContractId, publicView }: { roomId: string; endedContractId?: string; publicView: boolean }) {
  const store = useRental(); const muted = useThemeColor({}, 'muted'); const card = useThemeColor({}, 'card'); const border = useThemeColor({}, 'border'); const color = useThemeColor({}, 'text');
  const [report, setReport] = useState(''); const [showReport, setShowReport] = useState(false); const [busy, setBusy] = useState(false);
  const sendReport = async () => {
    if (busy || report.trim().length < 5) return;
    setBusy(true);
    try { await request('/reports', 'POST', { roomId, reason: report.trim() }); setReport(''); setShowReport(false); actionAlert('Đã gửi báo cáo', 'Quản trị viên sẽ xem xét tin đăng này.'); }
    catch (error) { actionAlert('Chưa gửi được', error instanceof Error ? error.message : 'Kiểm tra kết nối rồi thử lại.'); }
    finally { setBusy(false); }
  };
  const currentUser = store.currentUser;
  const canReport = publicView && (currentUser?.role === 'tenant' || currentUser?.role === 'viewer');
  if (!backendUrl || (!publicView && !endedContractId)) return null;
  return <Card>
    {publicView && <PublicReviews key={roomId} roomId={roomId}/>}
    {endedContractId && <ContractReview contractId={endedContractId}/>}
    {canReport && <View style={{ marginTop: 12, gap: 8 }}>{showReport ? <><TextInput value={report} onChangeText={setReport} multiline maxLength={2000} placeholder="Mô tả lý do báo cáo (ít nhất 5 ký tự)" placeholderTextColor={muted} style={[styles.input, styles.area, { backgroundColor: card, borderColor: border, color }]} /><PrimaryButton title={busy ? 'Đang gửi…' : 'Gửi báo cáo'} disabled={busy || report.trim().length < 5} tone="danger" onPress={() => void sendReport()} /><PrimaryButton title="Hủy" tone="ghost" disabled={busy} onPress={() => setShowReport(false)} /></> : <PrimaryButton title="Báo cáo tin đăng" tone="ghost" onPress={() => setShowReport(true)} />}</View>}
  </Card>;
}

const styles = StyleSheet.create({
  screenRoot: { flex: 1, backgroundColor: '#FFFFFF' },
  container: {
    padding: 16,
    gap: 12,
    paddingBottom: 40,
  },
  head: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: 'transparent',
  },
  code: {
    fontSize: 28,
    fontWeight: '800',
  },
  section: {
    fontSize: 16,
    fontWeight: '800',
  },
  galleryWrap: {
    backgroundColor: 'transparent',
    gap: 8,
  },
  gallery: {
    gap: 8,
    paddingVertical: 4,
  },
  photo: {
    width: 260,
    height: 180,
    borderRadius: 12,
  },
  strong: {
    fontSize: 18,
    fontWeight: '700',
  },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 16,
  },
  area: {
    minHeight: 80,
    textAlignVertical: 'top',
  },
  navButton: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: '#F4F7FB' },
  navActions: { flexDirection: 'row', gap: 7, backgroundColor: 'transparent' },
  detailContent: { paddingBottom: 24, gap: 16, backgroundColor: '#FFFFFF' },
  photoStage: { position: 'relative', width: '100%', height: 250, backgroundColor: '#E9F1F8' },
  heroPhoto: { width: '100%', height: '100%' },
  photoEmpty: { width: '100%', height: '100%', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: '#EAF3FC' },
  photoEmptyText: { color: '#7488A0', fontSize: 11 },
  photoCount: { position: 'absolute', right: 12, bottom: 12, paddingVertical: 5, paddingHorizontal: 10, borderRadius: 14, backgroundColor: 'rgba(25,36,52,0.72)' },
  photoCountText: { color: '#FFFFFF', fontSize: 10, fontWeight: '600' },
  thumbRail: { gap: 8, paddingHorizontal: 16, marginTop: -6 },
  thumbnail: { width: 58, height: 46, borderRadius: 8, borderWidth: 1, borderColor: '#E1E8F0' },
  activeThumbnail: { borderWidth: 2, borderColor: BLUE },
  editorWrap: { paddingHorizontal: 16 },
  titleBlock: { paddingHorizontal: 16, gap: 7 },
  roomTypeTag: { alignSelf: 'flex-start', borderRadius: 6, backgroundColor: '#EAF3FF', paddingHorizontal: 8, paddingVertical: 4 },
  roomTypeText: { color: BLUE, fontSize: 9, fontWeight: '800', letterSpacing: 0.4 },
  listingTitle: { color: '#17243B', fontSize: 18, fontWeight: '800' },
  listingPrice: { color: BLUE, fontSize: 18, fontWeight: '800' },
  priceUnit: { color: '#526178', fontSize: 11, fontWeight: '500' },
  addressText: { color: '#68778C', fontSize: 11, lineHeight: 17 },
  factsRow: { flexDirection: 'row', gap: 9, paddingHorizontal: 16 },
  factCard: { flex: 1, minHeight: 80, alignItems: 'center', justifyContent: 'center', gap: 4, borderRadius: 12, backgroundColor: '#F6F9FD', borderWidth: 1, borderColor: '#E9EEF5', paddingVertical: 8 },
  factValue: { color: '#25344A', fontSize: 11, fontWeight: '700' },
  factLabel: { color: '#8290A2', fontSize: 9 },
  sectionBlock: { paddingHorizontal: 16, gap: 10 },
  description: { color: '#536278', fontSize: 12, lineHeight: 19 },
  amenityGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  amenityChip: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 9, backgroundColor: '#F1F7FE', paddingHorizontal: 9, paddingVertical: 7 },
  amenityText: { color: '#46566C', fontSize: 10 },
  feeRow: { minHeight: 33, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomWidth: 1, borderBottomColor: '#EEF1F5' },
  feeLabel: { color: '#69778A', fontSize: 11 },
  feeValue: { color: '#26354A', fontSize: 11, fontWeight: '700' },
  bottomBar: { flexDirection: 'row', gap: 9, paddingHorizontal: 14, paddingVertical: 9, borderTopWidth: 1, borderTopColor: '#E9EDF3', backgroundColor: '#FFFFFF' },
  messageButton: { flex: 1, minHeight: 48, flexDirection: 'row', gap: 7, alignItems: 'center', justifyContent: 'center', borderRadius: 10, backgroundColor: BLUE },
  messageButtonText: { color: BLUE, fontSize: 12, fontWeight: '700' },
});
