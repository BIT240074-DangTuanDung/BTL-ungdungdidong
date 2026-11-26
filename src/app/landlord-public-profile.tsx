import { useEffect, useState } from 'react';
import { ScrollView } from 'react-native';
import { Text, TextInput } from '@/components/Themed';
import { Card, PrimaryButton } from '@/components/ui';
import { hub } from '@/components/RoomHub';
import { request } from '@/lib/backend';
import { useSaveAction } from '@/hooks/useSaveAction';

const endpoint = '/v1/me/landlord-profile';
type Profile = { displayName: string; bio: string; publicPhone: string | null; status: string; statusReason: string };
const input = { backgroundColor: '#F5F9FF', borderRadius: 8, padding: 12 };

export default function LandlordPublicProfile() {
  const [profile, setProfile] = useState<Profile | null>();
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [retry, setRetry] = useState(0);
  const { saving, save } = useSaveAction(setError);
  useEffect(() => {
    let active = true;
    void request<Profile | null>(endpoint).then(data => { if (active) setProfile(data); })
      .catch((cause: unknown) => { if (active) setError(cause instanceof Error ? cause.message : 'Chưa tải được hồ sơ.'); });
    return () => { active = false; };
  }, [retry]);
  return <ScrollView contentContainerStyle={hub.page} keyboardShouldPersistTaps="handled">
    <Text style={hub.title}>Hồ sơ công khai</Text>
    {profile ? <Card>
      <Text>{({ PENDING: 'Chờ duyệt', APPROVED: 'Đã duyệt', REJECTED: 'Bị từ chối', SUSPENDED: 'Đình chỉ' } as Record<string, string>)[profile.status]}</Text>
      {!!profile.statusReason && <Text>{profile.statusReason}</Text>}
      <Text>Tên công khai</Text>
      <TextInput accessibilityLabel="Tên công khai" value={profile.displayName} style={input} maxLength={200}
        onChangeText={displayName => { setProfile({ ...profile, displayName }); setSaved(false); }} />
      <Text>Giới thiệu chủ trọ</Text>
      <TextInput accessibilityLabel="Giới thiệu chủ trọ" value={profile.bio} style={input} maxLength={2000} multiline
        onChangeText={bio => { setProfile({ ...profile, bio }); setSaved(false); }} />
      <Text>Số điện thoại công khai (tùy chọn)</Text>
      <TextInput accessibilityLabel="Số điện thoại công khai" value={profile.publicPhone ?? ''} style={input} maxLength={30} keyboardType="phone-pad"
        onChangeText={publicPhone => { setProfile({ ...profile, publicPhone }); setSaved(false); }} />
      <PrimaryButton title={saving ? 'Đang lưu…' : 'Lưu thông tin công khai'} disabled={saving || profile.status === 'SUSPENDED'}
        onPress={() => void save(async () => {
          const { displayName, bio, publicPhone } = profile;
          setProfile(await request<Profile>(endpoint, 'PATCH', { displayName, bio, publicPhone: publicPhone || null }));
          setSaved(true);
        })} />
      {saved && <Text accessibilityLiveRegion="polite">Đã lưu hồ sơ công khai.</Text>}
    </Card> : !error && <Text>{profile === null ? 'Chưa có hồ sơ công khai.' : 'Đang tải hồ sơ…'}</Text>}
    {!!error && <><Text accessibilityRole="alert">{error}</Text>
      {!profile && <PrimaryButton title="Thử lại" onPress={() => { setError(''); setRetry(value => value + 1); }} />}</>}
  </ScrollView>;
}
