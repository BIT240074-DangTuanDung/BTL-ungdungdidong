import { actionAlert } from '@/lib/action-feedback';
import {
  useState } from 'react';
import { router } from 'expo-router';
import { KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  } from 'react-native';
import { Text,
  useThemeColor,
  TextInput,
} from '@/components/Themed';
import { Card, FieldLabel, PrimaryButton } from '@/components/ui';
import { useRental } from '@/context/RentalContext';
import { backendUrl, request } from '@/lib/backend';
import { useUnsavedChanges } from '@/hooks/useUnsavedChanges';

export default function AccountScreen() {
  const store = useRental();
  const card = useThemeColor({}, 'card');
  const border = useThemeColor({}, 'border');
  const text = useThemeColor({}, 'text');
  const muted = useThemeColor({}, 'muted');
  const [fullName, setFullName] = useState(store.currentUser?.fullName ?? '');
  const [phone, setPhone] = useState(store.currentUser?.phone ?? '');
  const [email, setEmail] = useState(store.currentUser?.email ?? '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [busy, setBusy] = useState(false);
  useUnsavedChanges(!!store.currentUser && (fullName.trim() !== store.currentUser.fullName || phone.trim() !== store.currentUser.phone ||
    email.trim().toLowerCase() !== (store.currentUser.email ?? '') || !!(currentPassword || newPassword)), busy);

  if (!store.currentUser) return <Text style={styles.notice}>Vui lòng đăng nhập để quản lý tài khoản.</Text>;
  const inputStyle = [styles.input, { backgroundColor: card, borderColor: border, color: text }];

  const saveProfile = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await store.updateProfile({ fullName, phone, email });
      actionAlert('Đã lưu', 'Thông tin hồ sơ đã được cập nhật.');
    } catch (error) {
      actionAlert('Chưa lưu được', error instanceof Error ? error.message : 'Kiểm tra kết nối rồi thử lại.');
    } finally { setBusy(false); }
  };

  const verifyEmail = async () => {
    if (busy) return;
    if (!backendUrl) { actionAlert('Chưa khả dụng', 'Cần kết nối máy chủ để gửi email xác minh.'); return; }
    setBusy(true);
    try {
      await request('/auth/email-verification/request', 'POST', {});
      actionAlert('Đã gửi email', 'Mở liên kết trong hộp thư để xác minh địa chỉ email.');
    } catch (error) {
      actionAlert('Chưa gửi được', error instanceof Error ? error.message : 'Kiểm tra cấu hình email máy chủ.');
    } finally { setBusy(false); }
  };

  const savePassword = async () => {
    if (busy) return;
    const minimumLength = backendUrl ? 12 : 8;
    if (!currentPassword || newPassword.length < minimumLength) {
      actionAlert('Mật khẩu chưa hợp lệ', `Nhập mật khẩu hiện tại và mật khẩu mới tối thiểu ${minimumLength} ký tự.`);
      return;
    }
    setBusy(true);
    try {
      await store.changePassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      actionAlert('Đã đổi mật khẩu', 'Vui lòng đăng nhập lại bằng mật khẩu mới.', [{ text: 'Đăng nhập', onPress: () => router.replace('/auth/login') }]);
    } catch (error) {
      actionAlert('Chưa đổi được mật khẩu', error instanceof Error ? error.message : 'Kiểm tra thông tin rồi thử lại.');
    } finally { setBusy(false); }
  };

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.flex}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.page}>
        <Card>
          <Text style={styles.title}>Thông tin hồ sơ</Text>
          <FieldLabel>Email</FieldLabel>
          <TextInput value={email} onChangeText={setEmail} placeholder="ban@example.com" placeholderTextColor={muted} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" style={inputStyle} />
          <Text style={[styles.hint, { color: muted }]}>{store.currentUser.emailVerifiedAt ? 'Email đã xác minh.' : 'Xác minh email để dùng chức năng đặt lại mật khẩu.'}</Text>
          {!store.currentUser.emailVerifiedAt && <PrimaryButton title={busy ? 'Đang gửi…' : 'Gửi liên kết xác minh'} tone="ghost" disabled={busy} onPress={() => void verifyEmail()} />}
          <FieldLabel>Họ và tên</FieldLabel>
          <TextInput value={fullName} onChangeText={setFullName} placeholder="Họ và tên" placeholderTextColor={muted} autoCapitalize="words" style={inputStyle} />
          <FieldLabel>Số điện thoại</FieldLabel>
          <TextInput value={phone} onChangeText={setPhone} placeholder="Số điện thoại" placeholderTextColor={muted} keyboardType="phone-pad" style={inputStyle} />
          <PrimaryButton title={busy ? 'Đang lưu…' : 'Lưu hồ sơ'} disabled={busy} onPress={() => void saveProfile()} />
        </Card>

        <Card>
          <Text style={styles.title}>Đổi mật khẩu</Text>
          <FieldLabel>Mật khẩu hiện tại</FieldLabel>
          <TextInput value={currentPassword} onChangeText={setCurrentPassword} placeholder="Nhập mật khẩu hiện tại" placeholderTextColor={muted} secureTextEntry autoCapitalize="none" style={inputStyle} />
          <FieldLabel>Mật khẩu mới</FieldLabel>
          <TextInput value={newPassword} onChangeText={setNewPassword} placeholder="Tối thiểu 8 ký tự" placeholderTextColor={muted} secureTextEntry autoCapitalize="none" style={inputStyle} />
          <Text style={[styles.hint, { color: muted }]}>{backendUrl ? 'Tài khoản máy chủ yêu cầu mật khẩu mới tối thiểu 12 ký tự.' : 'Tài khoản demo yêu cầu mật khẩu mới tối thiểu 8 ký tự.'}</Text>
          <PrimaryButton title={busy ? 'Đang lưu…' : 'Đổi mật khẩu'} tone="ghost" disabled={busy} onPress={() => void savePassword()} />
        </Card>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  page: { padding: 16, paddingBottom: 32, gap: 16 },
  title: { fontSize: 20, fontWeight: '800', marginBottom: 8 },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 12, fontSize: 16, marginBottom: 12 },
  hint: { fontSize: 13, marginBottom: 12 },
  notice: { padding: 24 },
});
