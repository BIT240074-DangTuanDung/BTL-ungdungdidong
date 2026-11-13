import {
  useState } from 'react';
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

export default function Properties() {
  const store = useRental();
  const [editingId, setEditingId] = useState<string>();
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const text = useThemeColor({}, 'text');
  const muted = useThemeColor({}, 'muted');
  const border = useThemeColor({}, 'border');
  const card = useThemeColor({}, 'card');

  if (store.currentUser?.role !== 'host') {
    return <Text style={styles.notice}>Chỉ chủ trọ được quản lý khu trọ.</Text>;
  }

  const resetForm = () => {
    setEditingId(undefined);
    setName('');
    setAddress('');
    setMessage('');
  };

  const save = async () => {
    if (busy) return;
    setMessage('');
    if (name.trim().length < 2) {
      setMessage('Tên khu trọ cần có ít nhất 2 ký tự.');
      return;
    }
    if (address.trim().length < 5) {
      setMessage('Nhập địa chỉ cụ thể hơn (ít nhất 5 ký tự).');
      return;
    }
    setBusy(true);
    try {
      await store.saveProperty(name, address, editingId);
      setMessage(editingId ? 'Đã cập nhật khu trọ.' : 'Đã thêm khu trọ.');
      setEditingId(undefined);
      setName('');
      setAddress('');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Không thể lưu khu trọ.');
    } finally {
      setBusy(false);
    }
  };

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
              onPress={() => {
                setEditingId(property.id);
                setName(property.name);
                setAddress(property.address);
                setMessage('');
              }}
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
            onChangeText={setAddress}
            placeholder="Số nhà, đường, phường/xã, tỉnh/thành"
            placeholderTextColor={muted}
            maxLength={300}
            returnKeyType="done"
            onSubmitEditing={() => void save()}
            style={[styles.input, { backgroundColor: card, borderColor: border, color: text }]}
          />
        </View>
        {!!message && <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={{ color: message.startsWith('Đã') ? muted : '#C63765' }}>{message}</Text>}
        <PrimaryButton title={busy ? 'Đang lưu…' : editingId ? 'Lưu thay đổi' : 'Thêm khu trọ'} disabled={busy} onPress={() => void save()} />
        {editingId && <PrimaryButton title="Hủy chỉnh sửa" tone="ghost" disabled={busy} onPress={resetForm} />}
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
