import {
  BackendError, backendUrl,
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
import { useSaveAction } from '@/hooks/useSaveAction';
import { useUnsavedChanges } from '@/hooks/useUnsavedChanges';
import type { User, UserRole } from '@/lib/types';

function passwordSize(value: string) {
  return [...value].reduce((size, character) => {
    const point = character.codePointAt(0)!;
    return size + (point <= 0x7f ? 1 : point <= 0x7ff ? 2 : point <= 0xffff ? 3 : 4);
  }, 0);
}

const fieldErrors: Record<string, string> = {
  username: 'Tên đăng nhập chưa hợp lệ.', email: 'Địa chỉ email chưa hợp lệ.',
  password: 'Mật khẩu chưa đáp ứng yêu cầu độ dài.', phone: 'Số điện thoại chưa hợp lệ.',
  fullName: 'Họ tên chưa hợp lệ.', propertyAddress: 'Địa chỉ khu trọ chưa hợp lệ.',
  propertyRoomCount: 'Số phòng đăng ký chưa hợp lệ.', 'invitation.code': 'Mã mời chưa đúng định dạng.',
  'invitation.propertyId': 'Hãy chọn khu trọ được ghi trên mã mời.',
};

export default function RegisterScreen() {
  const { role, returnTo } = useLocalSearchParams<{ role?: string; returnTo?: string }>();
  const invited = returnTo === '/auth/invitation';
  const goToLogin = () => router.replace(invited ? { pathname: '/auth/login', params: { returnTo } } : '/auth/login');
  const store = useRental();
  const { saving, save } = useSaveAction();
  const muted = useThemeColor({}, 'muted');
  const card = useThemeColor({}, 'card');
  const border = useThemeColor({}, 'border');
  const text = useThemeColor({}, 'text');
  const tint = useThemeColor({}, 'tint');
  const [properties, setProperties] = useState<{ id: string; name: string; owner?: { landlordProfile?: { displayName?: string | null } | null } }[]>([]);
  const [propertyError, setPropertyError] = useState('');
  const [useInvitation, setUseInvitation] = useState(invited);
  const [loadingProperties, setLoadingProperties] = useState(!!backendUrl && invited);
  useEffect(() => {
    if (!backendUrl || !useInvitation) return;
    let active = true;
    list<{ id: string; name: string; owner?: { landlordProfile?: { displayName?: string | null } | null } }>('/auth/registration-properties')
      .then(rows => { if (active) setProperties(rows); })
      .catch(error => { if (active) setPropertyError(error instanceof Error ? error.message : 'Không tải được danh sách nhà trọ.'); })
      .finally(() => { if (active) setLoadingProperties(false); });
    return () => { active = false; };
  }, [useInvitation]);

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
  const [registered, setRegistered] = useState('');
  const [formError, setFormError] = useState('');
  const { markSaved } = useUnsavedChanges(Object.entries(form).some(([key, value]) => key !== 'role' && value !== ''), saving);

  function showError(title: string, message: string) {
    if (Platform.OS === 'web') setFormError(`${title}. ${message}`);
    else Alert.alert(title, message);
  }

  const handleRegister = async () => {
    setFormError('');
    if (!form.username.trim() || !form.email.trim() || !form.password || !form.fullName.trim() || !form.phone.trim()) {
      showError('Thiếu thông tin', 'Vui lòng điền đầy đủ thông tin.');
      return;
    }
    if (form.role === 'tenant' && backendUrl && useInvitation && (!form.confirmCode.trim() || !form.propertyId)) {
      showError('Thiếu thông tin nhà trọ', 'Vui lòng nhập mã mời và chọn nhà trọ muốn đăng ký.');
      return;
    }
    if (form.role === 'host' && backendUrl && (form.propertyAddress.trim().length < 5 || form.propertyAddress.trim().length > 500
      || !/^(?:[1-9]\d{0,3}|10000)$/.test(form.propertyRoomCount.trim()))) {
      showError('Thông tin khu trọ chưa hợp lệ', 'Nhập địa chỉ từ 5–500 ký tự và số phòng từ 1 đến 10.000.');
      return;
    }

    if (backendUrl && !/^[a-zA-Z0-9_.-]{3,64}$/.test(form.username.trim())) {
      const message = form.username.includes('@')
        ? 'Ô Tên đăng nhập không nhận email. Hãy nhập tên riêng như dangtuandung; email xác minh nhập ở ô bên dưới.'
        : 'Tên đăng nhập cần từ 3–64 ký tự, chỉ gồm chữ không dấu, số, dấu chấm, gạch dưới hoặc gạch nối.';
      showError('Tên đăng nhập chưa hợp lệ', message);
      return;
    }

    if (form.email.trim().length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
      showError('Email chưa hợp lệ', 'Hãy nhập email đúng định dạng để nhận liên kết xác minh.');
      return;
    }

    if (form.password.length < (backendUrl ? 12 : 8)) {
      showError('Mật khẩu chưa đủ dài', backendUrl ? 'Mật khẩu cần có ít nhất 12 ký tự.' : 'Mật khẩu cần có ít nhất 8 ký tự.');
      return;
    }
    if (backendUrl && passwordSize(form.password) > 72) {
      showError('Mật khẩu quá dài', 'Hãy dùng mật khẩu ngắn hơn. Chữ có dấu và biểu tượng có thể chiếm nhiều ký tự lưu trữ hơn.');
      return;
    }
    if (backendUrl && form.fullName.trim().length > 200) {
      showError('Họ tên quá dài', 'Họ tên được nhập tối đa 200 ký tự.'); return;
    }
    const phone = form.phone.trim();
    if (backendUrl && (phone.length > 30 || !/^\+?\d[\d .()-]+$/.test(phone) || phone.replace(/\D/g, '').length < 5)) {
      showError('Số điện thoại chưa hợp lệ', 'Nhập số điện thoại có ít nhất 5 chữ số.'); return;
    }
    if (backendUrl && form.role === 'tenant' && useInvitation && !/^[\da-f]{32}$/i.test(form.confirmCode.trim())) {
      showError('Mã mời chưa hợp lệ', 'Nhập đúng 32 ký tự ghi trên mã mời.'); return;
    }
    let newUser: User | null;
    try {
      newUser = await store.register({
        username: form.username.trim(),
        email: form.email.trim().toLowerCase(),
        password: form.password,
        fullName: form.fullName.trim(),
        phone,
        role: form.role,
        ...(form.role === 'host' && backendUrl ? { propertyAddress: form.propertyAddress.trim(), propertyRoomCount: Number(form.propertyRoomCount) } : {}),
        ...(form.role === 'tenant' && backendUrl && useInvitation ? { invitation: { propertyId: form.propertyId, code: form.confirmCode.trim() } } : {}),
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'Kiểm tra thông tin và thử lại.';
      const diagnostics = error instanceof BackendError ? error.diagnostics ?? detail : detail;
      if (/Unrecognized keys?[\s\S]*(propertyAddress|propertyRoomCount)/i.test(diagnostics)) {
        showError('Chưa thể đăng ký chủ trọ', 'Máy chủ chưa hỗ trợ thông tin địa chỉ và số phòng. Vui lòng liên hệ quản trị viên rồi thử lại.');
      } else {
        const fields = error instanceof BackendError && error.status === 400 ? [...new Set(diagnostics.split('\n')
          .map(line => fieldErrors[line.split(':')[0]]).filter(Boolean))] : [];
        showError('Đăng ký thất bại', fields.length ? fields.join(' ') : detail);
      }
      return;
    }
    if (!newUser) {
      showError('Đăng ký thất bại', 'Không thể tạo tài khoản. Kiểm tra thông tin và thử lại.');
      return;
    }

    const emailStatus = newUser.emailVerificationSent === false ? ' Chưa gửi được email xác minh. Bạn có thể yêu cầu gửi lại từ trang tài khoản.' : ' Hãy kiểm tra email để xác minh địa chỉ.';
    const roleStatus = form.role === 'host' && backendUrl ? ' Hồ sơ chủ trọ đang chờ Admin phê duyệt. Bạn có thể đăng nhập để xem khu trọ ban đầu; sau khi được duyệt, bạn có thể tạo và chỉnh sửa khu trọ, đăng tin cho thuê.' : '';
    markSaved();
    if (Platform.OS === 'web') { setRegistered(`Tài khoản đã được tạo.${roleStatus}${emailStatus}`); return; }
    Alert.alert('Đăng ký thành công', `Tài khoản "${newUser.username}" đã được tạo.${roleStatus}${emailStatus}`, [
      { text: 'Đăng nhập', onPress: goToLogin },
    ]);
  };

  if (registered) return <View style={styles.container}>
    <Text style={styles.title}>Đăng ký thành công</Text><Text>{registered}</Text>
    <PrimaryButton title="Đăng nhập" onPress={goToLogin} />
  </View>;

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
          <TextInput value={form.propertyRoomCount} onChangeText={v => setForm(f => ({ ...f, propertyRoomCount: v.replace(/\D/g, '').slice(0, 5) }))} keyboardType="number-pad" placeholder="Ví dụ: 20" placeholderTextColor={muted} style={[styles.input, { backgroundColor: card, borderColor: border, color: text }]} />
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

        {form.role === 'tenant' && backendUrl && <PrimaryButton
          title={useInvitation ? 'Đăng ký không dùng mã mời' : 'Tôi đã có mã mời'}
          tone="ghost" onPress={() => {
            const enabled = !useInvitation;
            setPropertyError('');
            setLoadingProperties(enabled);
            setUseInvitation(enabled);
          }} />}
        {form.role === 'tenant' && backendUrl && useInvitation && <>
          <FieldLabel>Mã mời từ chủ trọ</FieldLabel>
          <TextInput value={form.confirmCode} onChangeText={v => setForm(f => ({ ...f, confirmCode: v }))} autoCapitalize="none" autoCorrect={false} placeholder="Nhập mã mời 32 ký tự" placeholderTextColor={muted} style={[styles.input, { backgroundColor: card, borderColor: border, color: text }]} />
          <FieldLabel>Chọn nhà trọ muốn thuê</FieldLabel>
          {propertyError ? <Text accessibilityRole="alert" style={{ color: '#B42318', marginBottom: 12 }}>{propertyError}</Text> : null}
          {properties.length === 0 && !propertyError ? <Text style={{ color: muted, marginBottom: 12 }}>{loadingProperties ? 'Đang tải danh sách nhà trọ…' : 'Chưa có khu trọ để chọn. Bạn vẫn có thể đăng ký không dùng mã mời.'}</Text> : null}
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
        {formError ? <Text accessibilityRole="alert" style={{ color: '#B42318' }}>{formError}</Text> : null}
        <PrimaryButton title={saving ? 'Đang đăng ký…' : 'Đăng ký tài khoản'} disabled={saving} onPress={() => save(handleRegister)} />
        <View style={styles.footer}>
          <Text style={{ color: muted }}>Đã có tài khoản? </Text>
          <PrimaryButton title="Đăng nhập" tone="ghost" onPress={goToLogin} />
        </View>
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
