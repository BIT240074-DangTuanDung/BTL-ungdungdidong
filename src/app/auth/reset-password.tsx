import {
  useState } from 'react';
import { KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  } from 'react-native';
import { router,
  useLocalSearchParams } from 'expo-router';
import { Text,
  useThemeColor,
  TextInput,
} from '@/components/Themed';
import { Card, FieldLabel, PrimaryButton } from '@/components/ui';
import { request } from '@/lib/backend';
import { useRental } from '@/context/RentalContext';
import { useUnsavedChanges } from '@/hooks/useUnsavedChanges';

export default function ResetPasswordScreen() {
  const signedIn = !!useRental().currentUser;
  const params = useLocalSearchParams<{ token?: string }>();
  const token = typeof params.token === 'string' ? params.token : '';
  const muted = useThemeColor({}, 'muted'); const card = useThemeColor({}, 'card'); const border = useThemeColor({}, 'border'); const color = useThemeColor({}, 'text');
  const [password, setPassword] = useState(''); const [confirm, setConfirm] = useState(''); const [error, setError] = useState(''); const [done, setDone] = useState(false); const [busy, setBusy] = useState(false);
  useUnsavedChanges(!done && !!(password || confirm), busy);
  const submit = async () => {
    setError('');
    if (!token) { setError('Liên kết không có mã đặt lại mật khẩu. Hãy mở từ email hoặc yêu cầu liên kết mới.'); return; }
    if (password.length < 12) { setError('Mật khẩu mới cần ít nhất 12 ký tự.'); return; }
    if (password !== confirm) { setError('Hai mật khẩu chưa khớp.'); return; }
    setBusy(true);
    try { await request('/auth/password-reset/complete', 'POST', { token, newPassword: password }); setDone(true); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Liên kết không hợp lệ hoặc đã hết hạn.'); }
    finally { setBusy(false); }
  };
  return <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}><ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.page}><Card>
    <Text style={styles.title}>Đặt mật khẩu mới</Text><Text style={{ color: muted, marginBottom: 16 }}>Liên kết đặt lại chỉ dùng một lần và hết hạn sau 30 phút.</Text>
    {!done ? <><FieldLabel>Mật khẩu mới</FieldLabel><TextInput value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" placeholder="Ít nhất 12 ký tự" placeholderTextColor={muted} style={[styles.input, { backgroundColor: card, borderColor: border, color }]} /><FieldLabel>Nhập lại mật khẩu</FieldLabel><TextInput value={confirm} onChangeText={setConfirm} secureTextEntry autoCapitalize="none" placeholder="Nhập lại mật khẩu" placeholderTextColor={muted} style={[styles.input, { backgroundColor: card, borderColor: border, color }]} />{!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}<PrimaryButton title={busy ? 'Đang lưu…' : 'Lưu mật khẩu mới'} disabled={busy} onPress={() => void submit()} /></> : <><Text style={styles.success}>Mật khẩu đã được đổi.{signedIn ? '' : ' Hãy đăng nhập bằng mật khẩu mới.'}</Text><PrimaryButton title={signedIn ? 'Về tài khoản' : 'Đăng nhập'} onPress={() => router.dismissTo(signedIn ? '/profile' : '/auth/login')} /></>}
  </Card></ScrollView></KeyboardAvoidingView>;
}
const styles = StyleSheet.create({ page: { flexGrow: 1, justifyContent: 'center', padding: 20 }, title: { fontSize: 25, fontWeight: '800', marginBottom: 12 }, input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 12, marginBottom: 16 }, error: { color: '#B42318', marginBottom: 12 }, success: { color: '#067647', marginBottom: 16 } });
