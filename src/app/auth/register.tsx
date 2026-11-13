import {
  backendUrl,
  list } from '@/lib/backend';
import { router,
  useLocalSearchParams } from 'expo-router';
import { useEffect,
  useState } from 'react';
import { Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  } from 'react-native';

import { Text,
  useThemeColor,
  TextInput,
} from '@/components/Themed';
import { FieldLabel, PrimaryButton } from '@/components/ui';
import { useRental } from '@/context/RentalContext';
import type { User, UserRole } from '@/lib/types';

export default function RegisterScreen() {
  const { role, returnTo } = useLocalSearchParams<{ role?: string; returnTo?: string }>();
  const invited = returnTo === '/auth/invitation';
  const goToLogin = () => router.replace(invited ? { pathname: '/auth/login', params: { returnTo } } : '/auth/login');
  const store = useRental();
  const muted = useThemeColor({}, 'muted');
  const card = useThemeColor({}, 'card');
  const border = useThemeColor({}, 'border');
  const text = useThemeColor({}, 'text');
  const tint = useThemeColor({}, 'tint');
  const [properties, setProperties] = useState<{ id: string; name: string; owner?: { landlordProfile?: { displayName?: string | null } | null } }[]>([]);
  const [propertyError, setPropertyError] = useState('');
  useEffect(() => {
    if (!backendUrl) return;
    let active = true;
    list<{ id: string; name: string; owner?: { landlordProfile?: { displayName?: string | null } | null } }>('/auth/registration-properties')
      .then(rows => { if (active) setProperties(rows); })
      .catch(error => { if (active) setPropertyError(error instanceof Error ? error.message : 'Không tải được danh sách nhà trọ.'); });
    return () => { active = false; };
  }, []);

  const [form, setForm] = useState({
    username: '',
    email: '',
    password: '',
    fullName: '',
    phone: '',
    role: (!invited && role === 'host' ? 'host' : 'tenant') as UserRole,
    confirmCode: '',
    propertyId: '',
    propertyAddress: '',
    propertyRoomCount: '',
  });
  const [showPassword, setShowPassword] = useState(false);

  const handleRegister = async () => {
    if (!form.username.trim() || !form.email.trim() || !form.password || !form.fullName.trim() || !form.phone.trim()) {
      Alert.alert('Lỗi', 'Vui lòng điền đầy đủ thông tin');
      return;
    }
    if (form.role === 'tenant' && backendUrl && (!form.confirmCode.trim() || !form.propertyId)) {
      Alert.alert('Thiếu thông tin nhà trọ', 'Vui lòng nhập mã mời và chọn nhà trọ muốn đăng ký.');
      return;
    }
    if (form.role === 'host' && backendUrl && (form.propertyAddress.trim().length < 5 || !/^[1-9]\d{0,3}$/.test(form.propertyRoomCount.trim()))) {
      Alert.alert('Thông tin khu trọ chưa hợp lệ', 'Nhập địa chỉ đầy đủ và số phòng từ 1 đến 9999.');
      return;
    }

    if (backendUrl && !/^[a-zA-Z0-9_.-]{3,64}$/.test(form.username.trim())) {
      const message = form.username.includes('@')
        ? 'Ô Tên đăng nhập không nhận email. Hãy nhập tên riêng như dangtuandung; email xác minh nhập ở ô bên dưới.'
        : 'Tên đăng nhập cần từ 3–64 ký tự, chỉ gồm chữ không dấu, số, dấu chấm, gạch dưới hoặc gạch nối.';
      Alert.alert('Tên đăng nhập chưa hợp lệ', message);
      return;
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
      Alert.alert('Email chưa hợp lệ', 'Hãy nhập email đúng định dạng để nhận liên kết xác minh.');
      return;
    }

    if (form.password.length < (backendUrl ? 12 : 8)) {
      Alert.alert('Mật khẩu chưa đủ dài', backendUrl ? 'Mật khẩu cần có ít nhất 12 ký tự.' : 'Mật khẩu cần có ít nhất 8 ký tự.');
      return;
    }
    let newUser: User | null;
    try {
      newUser = await store.register({
        username: form.username.trim(),
        email: form.email.trim().toLowerCase(),
        password: form.password,
        fullName: form.fullName.trim(),
        phone: form.phone.trim(),
        role: form.role,
        ...(form.role === 'host' && backendUrl ? { propertyAddress: form.propertyAddress.trim(), propertyRoomCount: Number(form.propertyRoomCount) } : {}),
        ...(form.role === 'tenant' && backendUrl ? { invitation: { propertyId: form.propertyId, code: form.confirmCode.trim() } } : {}),
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'Kiểm tra thông tin và thử lại.';
      if (/Unrecognized keys?.*(propertyAddress|propertyRoomCount)|Unrecognized keys?[\s\S]*(propertyAddress|propertyRoomCount)/i.test(detail)) {
        Alert.alert('Backend đang chạy phiên bản cũ', 'Máy chủ chưa nhận thông tin địa chỉ và số phòng. Hãy dừng Expo rồi chạy lại npm start; ứng dụng sẽ thay backend cũ và lấy địa chỉ mạng mới. Sau đó quét lại mã QR.');
      } else {
        Alert.alert('Đăng ký thất bại', detail);
      }
      return;
    }
    if (!newUser) {
      Alert.alert('Đăng ký thất bại', 'Không thể tạo tài khoản. Kiểm tra thông tin và thử lại.');
      return;
    }

    const emailStatus = newUser.emailVerificationSent === false ? ' Email chưa được gửi vì máy chủ chưa hoàn tất cấu hình Resend; bạn có thể gửi lại từ trang tài khoản.' : ' Hãy kiểm tra email để xác minh địa chỉ.';
    const roleStatus = form.role === 'host' && backendUrl ? ' Bạn có thể đăng nhập và bắt đầu quản lý nhà trọ ngay.' : '';
    if (invited && Platform.OS === 'web') { goToLogin(); return; }
    Alert.alert('Đăng ký thành công', `Tài khoản "${newUser.username}" đã được tạo.${roleStatus}${emailStatus}`, [
      { text: 'Đăng nhập', onPress: goToLogin },
    ]);
  };

  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={styles.container}>
        <Text style={styles.title}>Đăng ký tài khoản</Text>
        
        <FieldLabel>Vai trò</FieldLabel>
        <View style={styles.rolePicker}>
          {((invited ? ['tenant'] : ['tenant', 'host']) as UserRole[]).map((r) => (
            <Pressable
              key={r}
              onPress={() => setForm(f => ({ ...f, role: r }))}
              style={[
                styles.roleChip,
                { backgroundColor: form.role === r ? tint : card, borderColor: border },
              ]}>
              <Text style={{ color: form.role === r ? '#fff' : text, fontWeight: '600' }}>
                {r === 'host' ? 'Chủ trọ' : 'Người thuê'}
              </Text>
            </Pressable>
          ))}
        </View>

        <FieldLabel>Tên đăng nhập</FieldLabel>
        <TextInput
          value={form.username}
          onChangeText={(v) => setForm(f => ({ ...f, username: v }))}
          autoCapitalize="none"
          autoCorrect={false}
          placeholder="tendangnhapdenho"
          placeholderTextColor={muted}
          style={[styles.input, { backgroundColor: card, borderColor: border, color: text }]}
        />
        {backendUrl && <Text style={{ color: muted, marginTop: -10, marginBottom: 14 }}>Dùng tên đăng nhập riêng; không nhập email vào ô này.</Text>}

        <FieldLabel>Email (dùng để xác minh và đặt lại mật khẩu)</FieldLabel>
        <TextInput
          value={form.email}
          onChangeText={(v) => setForm(f => ({ ...f, email: v }))}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="email-address"
          placeholder="tenban@gmail.com hoặc tenban@icloud.com"
          placeholderTextColor={muted}
          style={[styles.input, { backgroundColor: card, borderColor: border, color: text }]}
        />

        <FieldLabel>Mật khẩu</FieldLabel>
        <View style={[styles.passwordField, { backgroundColor: card, borderColor: border }]}>
          <TextInput
            value={form.password}
            onChangeText={(v) => setForm(f => ({ ...f, password: v }))}
            secureTextEntry={!showPassword}
            placeholder="Nhập mật khẩu"
            placeholderTextColor={muted}
            style={[styles.passwordInput, { color: text }]}
          />
          <Pressable accessibilityRole="button" accessibilityLabel={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'} onPress={() => setShowPassword(value => !value)} hitSlop={10} style={styles.eyeButton}>
            <Text style={{ color: muted, fontSize: 18 }}>{showPassword ? '◉' : '◎'}</Text>
          </Pressable>
        </View>

        <FieldLabel>Họ và tên</FieldLabel>
        <TextInput
          value={form.fullName}
          onChangeText={(v) => setForm(f => ({ ...f, fullName: v }))}
          placeholder="Nguyễn Văn A"
          placeholderTextColor={muted}
          style={[styles.input, { backgroundColor: card, borderColor: border, color: text }]}
        />

        {form.role === 'host' && backendUrl && <>
          <FieldLabel>Địa chỉ khu trọ</FieldLabel>
          <TextInput value={form.propertyAddress} onChangeText={v => setForm(f => ({ ...f, propertyAddress: v }))} autoCapitalize="words" placeholder="Số nhà, đường, phường/xã, tỉnh/thành" placeholderTextColor={muted} style={[styles.input, { backgroundColor: card, borderColor: border, color: text }]} />
          <FieldLabel>Số phòng đăng ký</FieldLabel>
          <TextInput value={form.propertyRoomCount} onChangeText={v => setForm(f => ({ ...f, propertyRoomCount: v.replace(/\D/g, '').slice(0, 4) }))} keyboardType="number-pad" placeholder="Ví dụ: 20" placeholderTextColor={muted} style={[styles.input, { backgroundColor: card, borderColor: border, color: text }]} />
        </>}

        <FieldLabel>Số điện thoại</FieldLabel>
        <TextInput
          value={form.phone}
          onChangeText={(v) => setForm(f => ({ ...f, phone: v }))}
          keyboardType="phone-pad"
          placeholder="0912345678"
          placeholderTextColor={muted}
          style={[styles.input, { backgroundColor: card, borderColor: border, color: text }]}
        />

        <PrimaryButton title="Đăng ký tài khoản" onPress={handleRegister} />

        <View style={styles.footer}>
          <Text style={{ color: muted }}>Đã có tài khoản? </Text>
          <PrimaryButton title="Đăng nhập" tone="ghost" onPress={invited ? goToLogin : () => router.back()} />
        </View>
        {form.role === 'tenant' && backendUrl && <>
          <FieldLabel>Mã mời từ chủ trọ</FieldLabel>
          <TextInput value={form.confirmCode} onChangeText={v => setForm(f => ({ ...f, confirmCode: v }))} autoCapitalize="none" autoCorrect={false} placeholder="Nhập mã mời 32 ký tự" placeholderTextColor={muted} style={[styles.input, { backgroundColor: card, borderColor: border, color: text }]} />
          <FieldLabel>Chọn nhà trọ muốn thuê</FieldLabel>
          {propertyError ? <Text accessibilityRole="alert" style={{ color: '#B42318', marginBottom: 12 }}>{propertyError}</Text> : null}
          {properties.length === 0 && !propertyError ? <Text style={{ color: muted, marginBottom: 12 }}>Đang tải danh sách nhà trọ…</Text> : null}
          <View style={{ gap: 8, marginBottom: 16 }}>
            {properties.map(property => {
              const selected = form.propertyId === property.id;
              return <Pressable key={property.id} accessibilityRole="radio" accessibilityState={{ checked: selected }} onPress={() => setForm(f => ({ ...f, propertyId: property.id }))} style={[styles.propertyOption, { backgroundColor: selected ? tint : card, borderColor: border }]}>
                <Text style={{ color: selected ? '#fff' : text, fontWeight: '700' }}>{property.name}</Text>
                <Text style={{ color: selected ? '#fff' : muted, fontSize: 13 }}>Chủ trọ: {property.owner?.landlordProfile?.displayName || 'Chủ trọ'}</Text>
              </Pressable>;
            })}
          </View>
        </>}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    padding: 24,
    paddingTop: 24,
    width: '100%',
    maxWidth: 480,
    alignSelf: 'center',
    paddingBottom: 40,
  },
  title: {
    fontSize: 26,
    fontWeight: '800',
    marginBottom: 20,
  },
  rolePicker: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 16,
    backgroundColor: 'transparent',
  },
  roleChip: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
  },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 12,
    fontSize: 16,
    marginBottom: 16,
  },
  passwordField: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, marginBottom: 16 },
  passwordInput: { flex: 1, paddingVertical: 12, fontSize: 16 },
  eyeButton: { padding: 4 },
  propertyOption: { borderWidth: 1, borderRadius: 12, padding: 12, gap: 4 },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 16,
    backgroundColor: 'transparent',
  },
});
