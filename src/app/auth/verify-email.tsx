import {
  useEffect,
  useState } from 'react';
import { ScrollView,
  StyleSheet,
} from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Text } from '@/components/Themed';
import { Card, PrimaryButton } from '@/components/ui';
import { request } from '@/lib/backend';
import { useRental } from '@/context/RentalContext';

export default function VerifyEmailScreen() {
  const signedIn = !!useRental().currentUser;
  const params = useLocalSearchParams<{ token?: string }>();
  const token = typeof params.token === 'string' ? params.token : '';
  const [status, setStatus] = useState(token ? 'Đang xác minh email…' : 'Liên kết xác minh không có mã hợp lệ. Hãy yêu cầu gửi lại email từ tài khoản của bạn.');
  useEffect(() => { if (!token) return; let active = true; void request('/auth/verify-email', 'POST', { token }).then(() => { if (active) setStatus('Email đã được xác minh.'); }).catch(error => { if (active) setStatus(error instanceof Error ? error.message : 'Liên kết đã hết hạn hoặc không hợp lệ.'); }); return () => { active = false; }; }, [token]);
  return <ScrollView contentContainerStyle={styles.page}><Card><Text style={styles.title}>Xác minh email</Text><Text accessibilityLiveRegion="polite">{status}</Text><PrimaryButton title={signedIn ? 'Về tài khoản' : 'Đến đăng nhập'} tone="ghost" onPress={() => router.dismissTo(signedIn ? '/profile' : '/auth/login')} /></Card></ScrollView>;
}
const styles = StyleSheet.create({ page: { flexGrow: 1, justifyContent: 'center', padding: 20 }, title: { fontSize: 25, fontWeight: '800', marginBottom: 12 } });
