import {
  useSaveAction } from '@/hooks/useSaveAction';
import { router } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  } from 'react-native';

import { ImageGalleryEditor } from '@/components/ImageGalleryEditor';
import { Text,
  useThemeColor,
  TextInput,
} from '@/components/Themed';
import { FieldLabel, PrimaryButton } from '@/components/ui';
import { useRental } from '@/context/RentalContext';
import { RoomType } from '@/lib/types';

export default function NewRoomScreen() {
  const store = useRental();
  const {saving,save} = useSaveAction();
  const muted = useThemeColor({}, 'muted');
  const card = useThemeColor({}, 'card');
  const border = useThemeColor({}, 'border');
  const text = useThemeColor({}, 'text');
  const tint = useThemeColor({}, 'tint');
  const roomLimit = store.properties.find(property => (property.registeredRoomCount ?? 0) > 0)?.registeredRoomCount;
  const roomLimitReached = roomLimit !== undefined && store.rooms.length >= roomLimit;

  const [propertyId, setPropertyId] = useState(store.properties.length === 1 ? store.properties[0].id : "");
  const [form, setForm] = useState({
    code: '',
    type: 'standard' as RoomType,
    floor: '1',
    area: '20',
    price: '3000000',
    electricityRate: '3800',
    waterRate: '20000',
    amenities: 'Wifi, Nóng lạnh',
    description: '',
    images: [] as string[],
  });

  const set = (key: keyof typeof form, value: any) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  // Chỉ chủ trọ mới được thêm phòng mới
  if (store.userRole !== 'host' || store.currentUser?.role !== 'host') {
    return (
      <View style={[styles.container, { flex: 1, justifyContent: 'center', alignItems: 'center' }]}>
        <Text>Bạn không có quyền truy cập trang này.</Text>
        <PrimaryButton title="Quay lại" onPress={() => router.back()} />
      </View>
    );
  }

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={styles.container}>
        <FieldLabel>Khu trọ</FieldLabel>
        {store.properties.map(p=><PrimaryButton key={p.id} title={p.name} tone={propertyId===p.id?'primary':'ghost'} onPress={()=>setPropertyId(p.id)}/>)}
        {!store.properties.length && <Text>Hãy tạo khu trọ trước khi thêm phòng.</Text>}
        {roomLimit !== undefined && <Text style={{ color: roomLimitReached ? '#B42318' : muted, marginBottom: 12 }}>Đã tạo {store.rooms.length}/{roomLimit} phòng theo số lượng đăng ký.</Text>}
        {roomLimitReached && <Text style={{ color: '#B42318', marginBottom: 12 }}>Đã đạt số phòng tối đa đã đăng ký.</Text>}
        <FieldLabel>Mã phòng</FieldLabel>
        <TextInput value={form.code} onChangeText={(v) => set('code', v)} placeholder="P203" placeholderTextColor={muted} style={inputStyle(card, border, text)} />
        
        <FieldLabel>Loại phòng</FieldLabel>
        <View style={styles.typeSelector}>
          {(['standard', 'premium'] as RoomType[]).map((t) => (
            <Pressable
              key={t}
              onPress={() => set('type', t)}
              style={[
                styles.typeChip,
                { borderColor: border, backgroundColor: form.type === t ? tint : card },
              ]}>
              <Text style={{ color: form.type === t ? '#fff' : text, fontWeight: '600' }}>
                {t === 'premium' ? 'Cao cấp' : 'Thường'}
              </Text>
            </Pressable>
          ))}
        </View>

        <FieldLabel>Tầng</FieldLabel>
        <TextInput value={form.floor} onChangeText={(v) => set('floor', v)} keyboardType="number-pad" style={inputStyle(card, border, text)} />
        <FieldLabel>Diện tích (m²)</FieldLabel>
        <TextInput value={form.area} onChangeText={(v) => set('area', v)} keyboardType="decimal-pad" style={inputStyle(card, border, text)} />
        <FieldLabel>Giá thuê (đ/tháng)</FieldLabel>
        <TextInput value={form.price} onChangeText={(v) => set('price', v)} keyboardType="number-pad" style={inputStyle(card, border, text)} />
        <FieldLabel>Giá điện / kWh</FieldLabel>
        <TextInput value={form.electricityRate} onChangeText={(v) => set('electricityRate', v)} keyboardType="number-pad" style={inputStyle(card, border, text)} />
        <FieldLabel>Giá nước / m³</FieldLabel>
        <TextInput value={form.waterRate} onChangeText={(v) => set('waterRate', v)} keyboardType="number-pad" style={inputStyle(card, border, text)} />
        <FieldLabel>Tiện nghi (cách nhau bởi dấu phẩy)</FieldLabel>
        <TextInput value={form.amenities} onChangeText={(v) => set('amenities', v)} style={inputStyle(card, border, text)} />
        <FieldLabel>Mô tả</FieldLabel>
        <TextInput
          value={form.description}
          onChangeText={(v) => set('description', v)}
          multiline
          placeholder="Phòng thoáng, gần chợ..."
          placeholderTextColor={muted}
          style={[inputStyle(card, border, text), { minHeight: 90, textAlignVertical: 'top' }]}
        />
        <FieldLabel>Ảnh phòng</FieldLabel>
        <ImageGalleryEditor images={form.images} onChange={(images) => set('images', images)} />
        <PrimaryButton
          title={saving?'Đang lưu…':'Lưu phòng'}
          disabled={saving || roomLimitReached}
          onPress={() => void save(async () => {
            if (roomLimitReached) throw new Error(`Đã đạt giới hạn ${roomLimit} phòng đã đăng ký.`);
            if (!store.properties.some(p=>p.id===propertyId)) throw new Error('Vui lòng chọn khu trọ.');
            const floor = Number(form.floor);
            const area = Number(form.area);
            const price = Number(form.price);
            const electricityRate = Number(form.electricityRate);
            const waterRate = Number(form.waterRate);
            if (!form.code.trim()) throw new Error('Nhập mã phòng.');
            if (!Number.isInteger(floor) || floor < -10 || floor > 200) throw new Error('Tầng phải là số nguyên từ -10 đến 200.');
            if (!Number.isFinite(area) || area <= 0) throw new Error('Diện tích phải lớn hơn 0.');
            if (!Number.isFinite(price) || price <= 0) throw new Error('Giá thuê phải lớn hơn 0.');
            if (!Number.isFinite(electricityRate) || electricityRate < 0 || !Number.isFinite(waterRate) || waterRate < 0) {
              throw new Error('Đơn giá điện, nước phải là số không âm.');
            }
            await store.addRoom({
              propertyId,
              code: form.code.trim().toUpperCase(),
              type: form.type,
              floor,
              area,
              price,
              deposit: 0,
              electricityRate,
              waterRate,
              status: 'vacant',
              amenities: form.amenities.split(',').map((item) => item.trim()).filter(Boolean),
              description: form.description.trim(),
              listed: true,
              maxOccupants: 4, // Default value
              currentOccupantsCount: 0,
              images: form.images,
            });
            router.back();
          })}
        />
        <Text style={{ color: muted, textAlign: 'center' }}>Phòng mới sẽ được đăng tin cho thuê.</Text>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function inputStyle(backgroundColor: string, borderColor: string, color: string) {
  return {
    backgroundColor,
    borderColor,
    color,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 16,
    marginBottom: 12,
  };
}

const styles = StyleSheet.create({
  container: {
    padding: 16,
    paddingBottom: 40,
  },
  typeSelector: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12,
  },
  typeChip: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 10,
    alignItems: 'center',
  },
});
