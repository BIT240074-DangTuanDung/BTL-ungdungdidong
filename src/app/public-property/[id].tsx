import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useIsFocused, useLocalSearchParams } from 'expo-router';
import { PublicPropertyProfile, type PublicProperty } from '@/components/PublicPropertyProfile';
import { Text } from '@/components/Themed';
import { PrimaryButton } from '@/components/ui';
import { hub } from '@/components/RoomHub';
import { request } from '@/lib/backend';

export default function PropertyProfile() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <PropertyProfileContent key={id} id={id} />;
}

function PropertyProfileContent({ id }: { id: string }) {
  const focused = useIsFocused();
  const [property, setProperty] = useState<PublicProperty>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!id || !focused) return;
    let active = true;
    void request<PublicProperty>('/v1/public/properties/' + encodeURIComponent(id)).then(data => {
      if (active) { setProperty(data); setError(''); }
    }).catch((cause: unknown) => {
      if (active) {
        setProperty(undefined);
        setError(cause instanceof Error ? cause.message : 'Chưa tải được hồ sơ khu trọ.');
      }
    });
    return () => { active = false; };
  }, [id, focused, retry]);
  if (property) return <PublicPropertyProfile property={property} />;
  return <View style={hub.page}>
    <Text accessibilityRole={error ? 'alert' : undefined}>{!id ? 'Không tìm thấy khu trọ.' : error || 'Đang tải hồ sơ khu trọ…'}</Text>
    {!!error && <PrimaryButton title="Thử lại" onPress={() => { setError(''); setRetry(value => value + 1); }} />}
  </View>;
}
