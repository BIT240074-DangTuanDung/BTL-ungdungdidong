import {
  useEffect,
  useState } from 'react';
import { View,
} from 'react-native';
import { router } from 'expo-router';
import { Text } from './Themed';
import { MenuRow, hub } from './RoomHub';
import { list } from '@/lib/backend';
import { marketplaceEnabled } from '@/lib/marketplace';

export default function LandlordDirectory() {
  const [owners, setOwners] = useState<{userId: string; displayName: string}[]>([]);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!marketplaceEnabled) return;
    let active = true;
    list<{userId: string; displayName: string}>('/v1/public/landlords').then(rows => {
      if (active) setOwners(rows);
    }).catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, []);
  if (!marketplaceEnabled) return null;
  return <View style={{ gap: 8, marginVertical: 14 }}>
    <Text style={hub.section}>Chủ trọ đang cho thuê</Text>
    {error ? <Text>{error}</Text> : null}
    {owners.map(({userId: id, displayName: name}) => (
      <MenuRow key={id} title={name} icon="⌂" onPress={() => router.push({ pathname: '/landlord/[id]', params: { id } })} />
    ))}
  </View>;
}
