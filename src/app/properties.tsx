import { useState } from 'react';
import { router } from 'expo-router';
import { ScrollView,
  StyleSheet,
  View,
  } from 'react-native';
import { Text,
  useThemeColor,
  TextInput,
} from '@/components/Themed';
import { Card, FieldLabel, PrimaryButton } from '@/components/ui';
import { useRental } from '@/context/RentalContext';
import { useUnsavedChanges } from '@/hooks/useUnsavedChanges';
import { useSaveAction } from '@/hooks/useSaveAction';
import { useRequestReplay } from '@/hooks/useRequestReplay';
import { useBackendFeatures } from '@/components/FeatureAccess';
import { actionAlert } from '@/lib/action-feedback';
import { list, WriteOutcomeUnknownError } from '@/lib/backend';
import type { AppData } from '@/lib/types';

type Property = AppData['properties'][number];

export default function Properties() {
  const store = useRental();
  const features = useBackendFeatures();
  const replay = useRequestReplay(store.currentUser?.id, 'property.create', features?.requestReplay);
  const [editingId, setEditingId] = useState<string>();
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [description, setDescription] = useState('');
  const [amenities, setAmenities] = useState<string[]>([]);
  const [message, setMessage] = useState('');
  const [uncertain, setUncertain] = useState<{ ids: Set<string>; input: Pick<Property, 'name' | 'address' | 'description' | 'amenities'>; id?: string }>();
  const { saving: busy, save: runSave } = useSaveAction(setMessage);
  const text = useThemeColor({}, 'text');
  const muted = useThemeColor({}, 'muted');
  const border = useThemeColor({}, 'border');
  const card = useThemeColor({}, 'card');
  const original = store.properties.find(property => property.id === editingId);
  const { confirmDiscard } = useUnsavedChanges(name !== (original?.name ?? '') || address !== (original?.address ?? '') ||
    description !== (original?.description ?? '') || JSON.stringify(amenities) !== JSON.stringify(original?.amenities ?? []), busy);

  if (!store.ready) return <Text style={styles.notice}>Đang tải danh sách khu trọ…</Text>;
  if (store.currentUser?.role !== 'host') {
    return <Text style={styles.notice}>Chỉ chủ trọ được quản lý khu trọ.</Text>;
  }

  const resetForm = () => {
    setEditingId(undefined);
    setName('');
    setAddress('');
    setDescription('');
    setAmenities([]);
    setMessage('');
  };

  const save = () => runSave(async () => {
    if (uncertain) return;
    setMessage('');
    if (name.trim().length < 2) {
      setMessage('Tên khu trọ cần có ít nhất 2 ký tự.');
      return;
    }
    if (address.trim().length < 5) {
      setMessage('Nhập địa chỉ cụ thể hơn (ít nhất 5 ký tự).');
      return;
    }
    const input = { name: name.trim(), address: address.trim(), description: description.trim(), amenities: amenities.map(value => value.trim()).filter(Boolean) };
    let keyed = false;
    try {
      if (editingId) await store.saveProperty(input, editingId);
      else await replay.submit(key => {
        keyed = !!key;
        return key ? store.saveProperty(input, undefined, key) : store.saveProperty(input);
      });
      resetForm();
      setMessage(editingId ? 'Đã cập nhật khu trọ.' : 'Đã thêm khu trọ.');
    } catch (error) {
      if (!keyed && error instanceof WriteOutcomeUnknownError) {
        setUncertain({ input, id: editingId, ids: new Set(store.properties.map(property => property.id)) });
      }
      throw error;
    }
  });

  const checkPending = () => runSave(async () => {
    const outcome = await replay.check();
    if (!outcome?.completed) {
      setMessage(outcome?.expired ? 'Mã cũ đã hết hạn. Đối chiếu danh sách khu trọ trước khi bỏ mã và tạo mới.'
        : 'Máy chủ chưa ghi nhận kết quả. Bạn có thể gửi lại đúng nội dung bằng mã cũ.');
      return;
    }
    if (!editingId) resetForm();
    setMessage('Đã xác minh khu trọ được lưu trên máy chủ.');
    await store.refresh().catch(() => setMessage('Đã xác minh khu trọ được lưu. Hãy tải lại danh sách để cập nhật màn hình.'));
  });

  const reconcile = () => runSave(async () => {
    if (!uncertain) return;
    const { id, ids, input } = uncertain;
    const properties = await list<Property>('/properties');
    const match = properties.find(property => (id ? property.id === id : !ids.has(property.id))
      && property.name === input.name && property.address === input.address
      && (property.description ?? '') === input.description
      && JSON.stringify(property.amenities ?? []) === JSON.stringify(input.amenities));
    if (!match) {
      setMessage('Chưa tìm thấy thay đổi trên máy chủ. Hãy kiểm tra lại trước khi quyết định lưu lần nữa.');
      setUncertain(undefined);
      return;
    }
    setUncertain(undefined);
    resetForm();
    setMessage(id ? 'Đã kiểm tra trên máy chủ. Khu trọ đã được cập nhật.' : 'Đã kiểm tra trên máy chủ. Khu trọ đã được thêm.');
    await store.refresh().catch(() => setMessage('Đã tìm thấy khu trọ trên máy chủ. Hãy tải lại danh sách để cập nhật màn hình.'));
  });

  return (
    <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
      <View style={styles.intro}>
        <Text style={styles.title}>Quản lý khu trọ</Text>
        <Text style={[styles.subtitle, { color: muted }]}>Theo dõi địa chỉ và số phòng tại từng khu.</Text>
      </View>

      {store.properties.length === 0 ? (
        <Card>
          <Text style={styles.sectionTitle}>Chưa có khu trọ</Text>
          <Text style={{ color: muted }}>Thêm khu trọ đầu tiên để bắt đầu tạo và quản lý phòng.</Text>
        </Card>
      ) : store.properties.map((property) => {
        const rooms = store.rooms.filter((room) => room.propertyId === property.id);
        const vacant = rooms.filter((room) => room.status === 'vacant').length;
        return (
          <Card key={property.id}>
            <Text style={styles.sectionTitle}>{property.name}</Text>
            <Text style={{ color: muted }}>{property.address}</Text>
            {!!property.description && <Text>{property.description}</Text>}
            {!!property.amenities?.length && <Text>Tiện ích: {property.amenities.join(' · ')}</Text>}
            <View style={styles.stats}>
              <Text style={[styles.stat, { color: text }]}>{rooms.length} phòng đã tạo{property.registeredRoomCount ? ` · ${property.registeredRoomCount} phòng đăng ký ban đầu` : ''}</Text>
              <Text style={[styles.stat, { color: muted }]}>{vacant} phòng trống</Text>
            </View>
            <PrimaryButton
              title="Xem phòng trong khu"
              tone="ghost"
              onPress={() => router.push({ pathname: '/rooms', params: { propertyId: property.id } })}
            />
            <PrimaryButton
              title="Sửa thông tin"
              disabled={busy || !!uncertain}
              onPress={() => confirmDiscard(() => {
                setEditingId(property.id);
                setName(property.name);
                setAddress(property.address);
                setDescription(property.description ?? '');
                setAmenities(property.amenities ?? []);
                setMessage('');
              })}
            />
          </Card>
        );
      })}

      <Card>
        <Text style={styles.sectionTitle}>{editingId ? 'Cập nhật khu trọ' : 'Thêm khu trọ'}</Text>
        <View>
          <FieldLabel>Tên khu trọ</FieldLabel>
          <TextInput
            accessibilityLabel="Tên khu trọ"
            value={name}
            editable={!busy && !uncertain}
            onChangeText={setName}
            placeholder="Ví dụ: Khu trọ An Bình"
            placeholderTextColor={muted}
            maxLength={100}
            returnKeyType="next"
            style={[styles.input, { backgroundColor: card, borderColor: border, color: text }]}
          />
        </View>
        <View>
          <FieldLabel>Địa chỉ</FieldLabel>
          <TextInput
            accessibilityLabel="Địa chỉ khu trọ"
            value={address}
            editable={!busy && !uncertain}
            onChangeText={setAddress}
            placeholder="Số nhà, đường, phường/xã, tỉnh/thành"
            placeholderTextColor={muted}
            maxLength={300}
            returnKeyType="next"
            style={[styles.input, { backgroundColor: card, borderColor: border, color: text }]}
          />
        </View>
        <FieldLabel>Mô tả khu trọ</FieldLabel>
        <TextInput accessibilityLabel="Mô tả khu trọ" value={description} editable={!busy && !uncertain} onChangeText={setDescription} multiline maxLength={5000} style={[styles.input, { backgroundColor: card, borderColor: border, color: text }]} />
        <FieldLabel>Tiện ích của khu trọ</FieldLabel>
        {amenities.map((value, index) => (
          <View key={index}>
            <TextInput accessibilityLabel={`Tiện ích ${index + 1}`} value={value} maxLength={200}
              editable={!busy && !uncertain}
              onChangeText={next => setAmenities(items => items.map((item, i) => i === index ? next : item))}
              style={[styles.input, { backgroundColor: card, borderColor: border, color: text }]} />
            <PrimaryButton title={`Bỏ tiện ích ${index + 1}`} tone="ghost" disabled={busy || !!uncertain} onPress={() => setAmenities(items => items.filter((_, i) => i !== index))} />
          </View>
        ))}
        <PrimaryButton title="Thêm tiện ích" tone="ghost" disabled={amenities.length >= 50 || busy || !!uncertain} onPress={() => setAmenities(items => [...items, ''])} />
        {!!message && <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={{ color: message.startsWith('Đã') ? muted : '#C63765' }}>{message}</Text>}
        {replay.unavailable && <Text>Chưa đọc được mã lưu trên thiết bị. Hãy kiểm tra trước khi tạo khu trọ.</Text>}
        {replay.pending && <>
          <Text>Có yêu cầu tạo khu trọ chưa rõ kết quả. Hãy kiểm tra trước khi gửi lại cùng nội dung.</Text>
          <PrimaryButton title="Kiểm tra yêu cầu tạo khu trọ" tone="ghost" disabled={busy} onPress={() => void checkPending()} />
          {replay.expired && <PrimaryButton title="Bỏ mã đã hết hạn" tone="ghost" disabled={busy} onPress={() => actionAlert(
            'Bỏ mã thao tác cũ', 'Chỉ tiếp tục sau khi đã đối chiếu danh sách và xác định cần tạo khu trọ mới.',
            [{ text: 'Hủy', style: 'cancel' }, { text: 'Đã đối chiếu', onPress: () => void runSave(async () => {
              await replay.clearExpired();
              setMessage('Đã bỏ mã hết hạn. Bạn có thể tạo khu trọ mới.');
            }) }],
          )} />}
        </>}
        {uncertain
          ? <PrimaryButton title={busy ? 'Đang kiểm tra…' : 'Kiểm tra kết quả lưu'} disabled={busy} onPress={() => void reconcile()} />
          : <PrimaryButton title={busy ? 'Đang lưu…' : editingId ? 'Lưu thay đổi' : replay.pending ? 'Lưu lại cùng mã' : 'Thêm khu trọ'} disabled={busy || (!editingId && (replay.unavailable || replay.expired))} onPress={() => void save()} />}
        {!!editingId && <PrimaryButton title="Hủy chỉnh sửa" tone="ghost" disabled={busy || !!uncertain} onPress={() => confirmDiscard(resetForm)} />}
      </Card>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: 20, gap: 14, paddingBottom: 36 },
  intro: { gap: 4, marginBottom: 2 },
  title: { fontSize: 26, fontWeight: '700' },
  subtitle: { fontSize: 14, lineHeight: 20 },
  sectionTitle: { fontSize: 18, fontWeight: '700' },
  stats: { flexDirection: 'row', gap: 12, paddingVertical: 2 },
  stat: { fontSize: 13, fontWeight: '600' },
  input: { minHeight: 48, borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, fontSize: 16 },
  notice: { padding: 20 },
});
