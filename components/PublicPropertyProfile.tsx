import type { ReactNode } from 'react';
import { Linking, View } from 'react-native';
import { useRental } from '@/context/RentalContext';
import { actionAlert } from '@/lib/action-feedback';
import MarketplaceExplore from './MarketplaceExplore';
import { PropertyReviews } from './RentalReviews';
import { hub } from './RoomHub';
import { Text } from './Themed';
import { PrimaryButton } from './ui';

export type PublicProperty = { id: string; name: string; address: string; publicPhone?: string | null };

export function PublicPropertyProfile({ property, introduction }: { property: PublicProperty; introduction?: ReactNode }) {
  const role = useRental().currentUser?.role;
  const phone = property.publicPhone?.replace(/[^\d+]/g, '');
  return <MarketplaceExplore propertyId={property.id} headerContent={<View style={{ gap: 8 }}>
    <Text style={hub.title}>{property.name}</Text>
    <Text>{property.address}</Text>
    {introduction}
    {!!phone && <PrimaryButton title="Liên hệ chủ trọ" tone="ghost" onPress={() =>
      void Linking.openURL('tel:' + phone).catch(() => actionAlert('Chưa mở được cuộc gọi', 'Số công khai: ' + phone))} />}
    <PropertyReviews key={property.id} propertyId={property.id} canReport={role === 'tenant' || role === 'viewer'} />
  </View>} />;
}
