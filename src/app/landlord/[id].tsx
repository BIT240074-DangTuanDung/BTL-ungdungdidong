import {
  useEffect,
  useState } from 'react';
import { View,
} from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { Text } from '@/components/Themed';
import MarketplaceExplore from '@/components/MarketplaceExplore';
import { request } from '@/lib/backend';
export default function LandlordPublic() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [profile, setProfile] = useState<{
      displayName: string;
      bio: string;
      publicPhone: string | null;
    } | null>(null),
    [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    void request<typeof profile>('/v1/public/landlords/' + id)
      .then((data) => {
        if (active) setProfile(data);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [id]);
  if (!profile)
    return <Text style={{ padding: 20 }}>{error || 'Đang tải…'}</Text>;
  return (
    <View style={{ flex: 1 }}>
      <View style={{ padding: 20, gap: 8 }}>
        <Text style={{ fontSize: 24, fontWeight: '700' }}>
          {profile.displayName}
        </Text>
        <Text>{profile.bio}</Text>
        {profile.publicPhone && <Text>{profile.publicPhone}</Text>}
      </View>
      <MarketplaceExplore landlordId={id} />
    </View>
  );
}
