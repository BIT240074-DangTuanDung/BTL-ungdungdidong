import {
  useState } from 'react';
import { KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  } from 'react-native';
import { router } from 'expo-router';
import { Text,
  useThemeColor,
  TextInput,
} from '@/components/Themed';
import { Card, FieldLabel, PrimaryButton } from '@/components/ui';
import { request } from '@/lib/backend';

export default function ForgotPasswordScreen() {
  const muted = useThemeColor({}, 'muted');
  const card = useThemeColor({}, 'card');
  const border = useThemeColor({}, 'border');
  const color = useThemeColor({}, 'text');
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async () => {
    if (busy) return;
    setMessage(''); setError('');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) { setError('Nhập một địa chỉ email hợp lệ.'); return; }
    setBusy(true);
    try {
      const result = await request<{ message: string }>('/auth/password-reset/request', 'POST', { email: email.trim().toLowerCase() });
      setMessage(result.message);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Không gửi được yêu cầu.');
    } finally { setBusy(false); }
  };
  return <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}><ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.page}>
    <Card><Text style={styles.title}>Quên mật khẩu</Text><Text style={{ color: muted, marginBottom: 18 }}>Nhập email đã xác minh. Liên kết có thời hạn và chỉ dùng một lần.</Text>
      <FieldLabel>Email</FieldLabel><TextInput value={email} onChangeText={setEmail} autoCapitalize="none" autoCorrect={false} keyboardType="email-address" placeholder="ban@example.com" placeholderTextColor={muted} style={[styles.input, { backgroundColor: card, borderColor: border, color }]} />
      {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}{!!message && <Text accessibilityLiveRegion="polite" style={styles.message}>{message}</Text>}
      <PrimaryButton title={busy ? 'Đang gửi…' : 'Gửi liên kết đặt lại'} disabled={busy} onPress={() => void send()} /><PrimaryButton title="Quay lại đăng nhập" tone="ghost" onPress={() => router.replace('/auth/login')} />
    </Card>
  </ScrollView></KeyboardAvoidingView>;
}
const styles = StyleSheet.create({ page: { flexGrow: 1, justifyContent: 'center', padding: 20 }, title: { fontSize: 25, fontWeight: '800', marginBottom: 12 }, input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 12, marginBottom: 16 }, error: { color: '#B42318', marginBottom: 12 }, message: { color: '#067647', marginBottom: 12 } });
