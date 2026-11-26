import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  } from 'react-native';

import { Text,
  useThemeColor,
  TextInput,
} from '@/components/Themed';
import { FieldLabel, PrimaryButton } from '@/components/ui';
import { useRental } from '@/context/RentalContext';
import { backendUrl } from '@/lib/backend';
import { useSaveAction } from '@/hooks/useSaveAction';
import { backOrReplace } from '@/lib/navigation';
import { useUnsavedChanges } from '@/hooks/useUnsavedChanges';

export default function NewTenantScreen() {
  const { roomId } = useLocalSearchParams<{ roomId?: string }>();
  const store = useRental();
  const { saving, save } = useSaveAction();
  const muted = useThemeColor({}, 'muted');
  const card = useThemeColor({}, 'card');
  const border = useThemeColor({}, 'border');
  const text = useThemeColor({}, 'text');
  const [form, setForm] = useState({
    fullName: '',
    phone: '',
    idNumber: '',
    note: '',
  });
  const { markSaved } = useUnsavedChanges(Object.values(form).some(Boolean), saving);

  if (store.userRole !== 'host') return <Text style={{padding:24}}>Chỉ chủ trọ được truy cập mục này.</Text>;

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={styles.container}>
        <FieldLabel>Họ và tên</FieldLabel>
        <TextInput
          value={form.fullName}
          onChangeText={(fullName) => setForm((p) => ({ ...p, fullName }))}
          placeholder="Nguyễn Văn A"
          placeholderTextColor={muted}
          style={input(card, border, text)}
        />
        <FieldLabel>Số điện thoại</FieldLabel>
        <TextInput
          value={form.phone}
          onChangeText={(phone) => setForm((p) => ({ ...p, phone }))}
          keyboardType="phone-pad"
          placeholder="09..."
          placeholderTextColor={muted}
          style={input(card, border, text)}
        />
        <FieldLabel>CCCD / CMND</FieldLabel>
        <TextInput
          value={form.idNumber}
          onChangeText={(idNumber) => setForm((p) => ({ ...p, idNumber }))}
          placeholder="012345678901"
          placeholderTextColor={muted}
          style={input(card, border, text)}
        />
        <FieldLabel>Ghi chú</FieldLabel>
        <TextInput
          value={form.note}
          onChangeText={(note) => setForm((p) => ({ ...p, note }))}
          multiline
          style={[input(card, border, text), { minHeight: 80, textAlignVertical: 'top' }]}
        />
        <PrimaryButton title={saving ? 'Đang lưu…' : roomId && !backendUrl ? 'Lưu và cho thuê phòng' : 'Lưu khách thuê'} disabled={saving} onPress={() => void save(async () => {
          if (!form.fullName.trim() || !form.phone.trim()) throw new Error('Cần họ tên và số điện thoại.');
          const room = roomId ? store.roomById(roomId) : undefined;
          if (roomId && (!room || !['vacant', 'reserved'].includes(room.status) || store.activeContractForRoom(roomId))) {
            throw new Error('Phòng không còn trống để cho thuê.');
          }
          const tenantId = await store.addTenant({
            fullName: form.fullName.trim(),
            phone: form.phone.trim(),
            idNumber: form.idNumber.trim(),
            note: form.note.trim(),
          });
          if (!tenantId) throw new Error('Không tạo được hồ sơ khách thuê.');
          if (!backendUrl && roomId) await store.rentOut(roomId, tenantId, new Date().toISOString().slice(0, 10));
          markSaved();
          backOrReplace('/tenants');
        })} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function input(backgroundColor: string, borderColor: string, color: string) {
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
});
