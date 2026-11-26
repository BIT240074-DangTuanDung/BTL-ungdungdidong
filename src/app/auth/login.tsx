import LandlordDirectory from '@/components/LandlordDirectory';
import {
  PrimaryButton } from '@/components/ui';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Redirect, router,
  useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef,
  useState } from 'react';
import {
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
  } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Text,
  TextInput,
} from '@/components/Themed';
import { useRental } from '@/context/RentalContext';
import { backendUrl } from '@/lib/backend';
import { marketplaceEnabled } from '@/lib/marketplace';
import { signInDestination } from '@/lib/navigation';
import { demoRoomPhotos } from '@/lib/room-photos';

const BLUE = '#0866D9';
const DARK_BLUE = '#0752B5';
const REMEMBERED_LOGIN_KEY = '@hethongquanlytro/remembered-login';

function RoomPhotoIllustration() {
  return (
    <View accessible accessibilityLabel="Ảnh minh họa không gian phòng trọ" style={styles.photoFrame}>
      <Image source={demoRoomPhotos.standardOne} style={styles.photoImage} resizeMode="cover" />
    </View>
  );
}

export default function LoginScreen() {
  const { returnTo } = useLocalSearchParams<{ returnTo?: string }>();
  const store = useRental();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberLogin, setRememberLogin] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [directoryRefresh, setDirectoryRefresh] = useState(0);
  const [refreshingDirectory, setRefreshingDirectory] = useState(false);
  const finishDirectoryRefresh = useCallback(() => setRefreshingDirectory(false), []);
  const loginInProgress = useRef(false);

  useEffect(() => {
    AsyncStorage.getItem(REMEMBERED_LOGIN_KEY).then((saved) => {
      if (saved) {
        setIdentifier(saved);
        setRememberLogin(true);
      }
    }).catch(() => undefined);
  }, []);

  const handleLogin = async () => {
    if (loginInProgress.current) return;
    setError('');
    const value = identifier.trim();
    if (!value) {
      setError('Vui lòng nhập email hoặc số điện thoại.');
      return;
    }

    const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
    const validPhone = /^\+?[0-9][0-9\s().-]{7,17}$/.test(value);
    const validUsername = /^[a-zA-Z0-9_.-]{3,64}$/.test(value);
    if (!validEmail && !validPhone && !validUsername) {
      setError('Email hoặc số điện thoại chưa đúng định dạng.');
      return;
    }
    if (!password) {
      setError('Vui lòng nhập mật khẩu.');
      return;
    }
    if (password.length < (backendUrl ? 12 : 8)) {
      setError(`Mật khẩu cần có ít nhất ${backendUrl ? 12 : 8} ký tự.`);
      return;
    }
    loginInProgress.current = true;
    setSubmitting(true);
    try {
      const user = await store.login(value, password, rememberLogin);
      if (!user) {
        setError('Không thể đăng nhập. Kiểm tra thông tin hoặc kết nối máy chủ.');
        return;
      }
      try {
        if (rememberLogin) await AsyncStorage.setItem(REMEMBERED_LOGIN_KEY, value);
        else await AsyncStorage.removeItem(REMEMBERED_LOGIN_KEY);
      } catch {
        // A local storage failure should not block an authenticated session.
      }
      router.dismissTo(signInDestination(returnTo, user.role));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Đã xảy ra lỗi khi đăng nhập. Vui lòng thử lại.');
    } finally {
      loginInProgress.current = false;
      setSubmitting(false);
    }
  };

  if (store.currentUser && !submitting) return <Redirect href="/(tabs)" />;
  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          refreshControl={marketplaceEnabled ? <RefreshControl refreshing={refreshingDirectory}
            onRefresh={() => {
              setRefreshingDirectory(true);
              setDirectoryRefresh(version => version + 1);
            }} tintColor={BLUE} /> : undefined}
          showsVerticalScrollIndicator={false}>
          <View style={styles.page}>
            <View style={styles.hero}>
              <View style={styles.brand}>
                <View style={styles.logoMark}><Text style={styles.logoGlyph}>⌂</Text></View>
                <Text style={styles.logoText}>ThuêTrọ</Text>
                <Text style={styles.tagline}>Tìm phòng dễ dàng{ '\n' }Quản lý hiệu quả</Text>
              </View>
              <RoomPhotoIllustration />
            </View>

            <View style={styles.formCard}>
              <View style={styles.tabs}>
                <View style={styles.activeTab}>
                  <Text accessibilityRole="header" style={styles.activeTabText}>Đăng nhập</Text>
                </View>
                <Pressable accessibilityRole="tab" onPress={() => router.push(returnTo === '/auth/invitation' ? { pathname: '/auth/register', params: { role: 'tenant', returnTo } } : '/auth/role')} style={styles.inactiveTab}>
                  <Text style={styles.inactiveTabText}>Đăng ký</Text>
                </Pressable>
              </View>

              <View style={styles.field}>
                <Text style={styles.fieldIcon}>♙</Text>
                <TextInput
                  accessibilityLabel="Email hoặc số điện thoại"
                  value={identifier}
                  onChangeText={(value) => { setIdentifier(value); setError(''); }}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="default"
                  placeholder="Email hoặc số điện thoại"
                  placeholderTextColor="#191919"
                  returnKeyType="next"
                  style={styles.input}
                />
              </View>

              <View style={styles.field}>
                <Text style={styles.fieldIcon}>▣</Text>
                <TextInput
                  accessibilityLabel="Mật khẩu"
                  value={password}
                  onChangeText={(value) => { setPassword(value); setError(''); }}
                  secureTextEntry={!showPassword}
                  placeholder="Mật khẩu"
                  placeholderTextColor="#191919"
                  returnKeyType="done"
                  onSubmitEditing={handleLogin}
                  style={styles.input}
                />
                <Pressable accessibilityRole="button" accessibilityLabel={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'} onPress={() => setShowPassword((visible) => !visible)} hitSlop={10}>
                  <Text style={styles.eyeIcon}>{showPassword ? '◉' : '◎'}</Text>
                </Pressable>
              </View>

              <View style={styles.optionsRow}>
                <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: rememberLogin }} onPress={() => setRememberLogin((checked) => !checked)} style={styles.remember}>
                  <View style={[styles.checkbox, rememberLogin && styles.checkboxChecked]}>
                    {rememberLogin && <Text style={styles.checkmark}>✓</Text>}
                  </View>
                  <Text style={styles.optionText}>Ghi nhớ đăng nhập</Text>
                </Pressable>
                <Pressable onPress={() => router.push('/auth/forgot-password')}>
                  <Text style={styles.forgotText}>Quên mật khẩu?</Text>
                </Pressable>
              </View>

              {!!error && <Text accessibilityRole="alert" style={styles.errorText}>{error}</Text>}

              <Pressable accessibilityRole="button" disabled={submitting} onPress={handleLogin} style={({ pressed }) => [styles.loginButton, pressed && styles.buttonPressed, submitting && styles.buttonDisabled]}>
                <Text style={styles.loginButtonText}>{submitting ? 'Đang đăng nhập…' : error ? 'Thử đăng nhập lại' : 'Đăng nhập'}</Text>
              </Pressable>

            </View>
            {marketplaceEnabled && <PrimaryButton title="Khám phá phòng trọ" tone="ghost" onPress={() => router.navigate('/find-room')} />}
            <LandlordDirectory fromSignIn refreshVersion={directoryRefresh} onRefreshFinished={finishDirectoryRefresh} />
            <Text style={styles.footerText}>ThuêTrọ · Tìm nơi ở phù hợp với bạn</Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  safeArea: { flex: 1, backgroundColor: '#F5F9FF' },
  scrollContent: { flexGrow: 1 },
  page: { width: '100%', maxWidth: 480, alignSelf: 'center', flex: 1, paddingBottom: 12, backgroundColor: '#F5F9FF' },
  hero: { minHeight: 230, overflow: 'hidden', backgroundColor: '#D8EDFF', flexDirection: 'row', alignItems: 'center', paddingHorizontal: 22 },
  brand: { zIndex: 2, width: '52%', alignItems: 'center' },
  logoMark: { width: 46, height: 46, backgroundColor: BLUE, borderRadius: 15, alignItems: 'center', justifyContent: 'center', marginBottom: 3 },
  logoGlyph: { color: '#FFFFFF', fontSize: 33, lineHeight: 39, fontWeight: '700' },
  logoText: { fontSize: 27, color: DARK_BLUE, fontWeight: '800', letterSpacing: -0.6 },
  tagline: { marginTop: 5, textAlign: 'center', color: '#263B55', fontSize: 12, lineHeight: 18, fontWeight: '500' },
  photoFrame: { position: 'absolute', right: 13, bottom: 22, width: '46%', height: 148, overflow: 'hidden', borderRadius: 19, borderWidth: 3, borderColor: '#FFFFFF', backgroundColor: '#DDEBFA', elevation: 4, shadowColor: '#174B83', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.18, shadowRadius: 8 },
  photoImage: { width: '100%', height: '100%' },
  formCard: { marginHorizontal: 14, marginTop: -18, paddingHorizontal: 16, paddingBottom: 18, borderRadius: 20, backgroundColor: '#FFFFFF', elevation: 5, shadowColor: '#174B83', shadowOffset: { width: 0, height: 5 }, shadowOpacity: 0.12, shadowRadius: 12 },
  tabs: { flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: '#E4EAF2', marginBottom: 17 },
  activeTab: { flex: 1, height: 47, alignItems: 'center', justifyContent: 'center', borderBottomWidth: 2, borderBottomColor: BLUE },
  inactiveTab: { flex: 1, height: 47, alignItems: 'center', justifyContent: 'center' },
  activeTabText: { color: BLUE, fontSize: 14, fontWeight: '700' },
  inactiveTabText: { color: '#344258', fontSize: 14, fontWeight: '600' },
  field: { minHeight: 44, flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: '#DCE5F0', backgroundColor: '#FFFFFF', borderRadius: 10, paddingHorizontal: 11, marginBottom: 10 },
  fieldIcon: { color: BLUE, fontSize: 18, width: 26 },
  input: { flex: 1, minHeight: 44, paddingVertical: 8, color: '#17283F', fontSize: 13 },
  eyeIcon: { color: '#64748B', fontSize: 17, paddingLeft: 8 },
  optionsRow: { minHeight: 31, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 11 },
  remember: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  checkbox: { width: 16, height: 16, borderRadius: 3, borderWidth: 1, borderColor: '#9CAABD', alignItems: 'center', justifyContent: 'center' },
  checkboxChecked: { backgroundColor: BLUE, borderColor: BLUE },
  checkmark: { color: '#FFFFFF', fontSize: 12, lineHeight: 15, fontWeight: '800' },
  optionText: { color: '#39485E', fontSize: 11 },
  forgotText: { color: BLUE, fontSize: 11, fontWeight: '600' },
  errorText: { color: '#C62828', fontSize: 12, lineHeight: 17, marginBottom: 9 },
  loginButton: { minHeight: 45, borderRadius: 10, backgroundColor: BLUE, alignItems: 'center', justifyContent: 'center', shadowColor: BLUE, shadowOffset: { width: 0, height: 3 }, shadowOpacity: 0.22, shadowRadius: 5, elevation: 3 },
  loginButtonText: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
  buttonPressed: { opacity: 0.82 },
  buttonDisabled: { opacity: 0.6 },
  footerText: { alignSelf: 'center', color: '#8B98A9', fontSize: 10, marginTop: 12 },
});
