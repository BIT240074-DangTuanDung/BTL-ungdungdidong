import {
  useEffect,
  useState } from 'react';
import { View,
} from 'react-native';
import { useIsFocused, useLocalSearchParams } from 'expo-router';
import { Text } from '@/components/Themed';
import { PrimaryButton } from '@/components/ui';
import MarketplaceExplore from '@/components/MarketplaceExplore';
import { BackendError, request } from '@/lib/backend';
import { displayText } from '@/lib/presentation';
export default function LandlordPublic() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <LandlordContent key={id} id={id} />;
}

function LandlordContent({ id }: { id: string }) {
  const [profile, setProfile] = useState<{
      displayName: string;
      bio: string;
      publicPhone: string | null;
    } | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const focused = useIsFocused();
  useEffect(() => {
    if (!id || !focused) return;
    let active = true;
    void request<typeof profile>('/v1/public/landlords/' + encodeURIComponent(id))
      .then((data) => {
        if (active) {
          setProfile(data);
          setError(data ? '' : 'Chưa có thông tin chủ trọ.');
        }
      })
      .catch((e) => {
        if (active) {
          setProfile(null);
          setError(e instanceof BackendError && e.status === 404 ?
            'Không tìm thấy chủ trọ hoặc hồ sơ đã ngừng hiển thị.' : 'Chưa tải được thông tin chủ trọ. Vui lòng thử lại.');
        }
      });
    return () => {
      active = false;
    };
  }, [id, attempt, focused]);
  if (!id) return <Text style={{ padding: 20 }}>Không tìm thấy thông tin chủ trọ.</Text>;
  if (!profile)
    return <View style={{ padding: 20, gap: 12 }}>
      <Text accessibilityRole={error ? 'alert' : undefined}>{error || 'Đang tải thông tin chủ trọ…'}</Text>
      {error ? <PrimaryButton title="Thử lại" onPress={() => { setError(''); setAttempt(value => value + 1); }} /> : null}
    </View>;
  return (
    <View style={{ flex: 1 }}>
      <View style={{ padding: 20, gap: 8 }}>
        <Text style={{ fontSize: 24, fontWeight: '700' }}>
          {displayText(profile.displayName, 'Chủ trọ')}
        </Text>
        {displayText(profile.bio, '') ? <Text>{profile.bio}</Text> : null}
        {displayText(profile.publicPhone, '') ? <Text>{profile.publicPhone}</Text> : null}
      </View>
      <MarketplaceExplore landlordId={id} />
    </View>
  );
}
