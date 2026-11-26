import { Image, Pressable, StyleSheet, View } from 'react-native';
import { SymbolView } from 'expo-symbols';
import { router } from 'expo-router';
import { Text } from './Themed';
import { useRental } from '@/context/RentalContext';
import { useSaveAction } from '@/hooks/useSaveAction';
import { roomImageSource } from '@/lib/backend';
import { formatVnd } from '@/lib/format';
import { discountPeriodLabel, type PublicCampaign } from '@/lib/campaigns';
import type { Listing } from '@/lib/marketplace';

export function MarketplaceRoomCard({ listing, promotion }: { listing: Listing; promotion?: PublicCampaign }) {
  const { currentUser, toggleFavorite } = useRental();
  const favorite = currentUser?.favorites?.includes(listing.roomId) ?? false;
  const { saving, save } = useSaveAction();
  const canSave = currentUser?.role === 'tenant';
  const image = listing.images[0];
  return (
    <View style={styles.card}>
      <Pressable accessibilityRole="link" accessibilityLabel={'Xem phòng ' + listing.title}
        onPress={() => router.push({ pathname: '/listing/[id]', params: { id: listing.id } })}>
        {image ? <Image source={roomImageSource(image)} resizeMode="cover" style={styles.photo} /> :
          <View style={styles.placeholder}>
            <SymbolView name={{ ios: 'photo', android: 'image', web: 'image' }} size={22} tintColor="#476488" />
            <Text style={styles.secondary}>Chưa có ảnh</Text>
          </View>}
        <View style={styles.copy}>
          <Text style={styles.title} numberOfLines={2}>{listing.title}</Text>
          <Text style={styles.secondary} numberOfLines={2}>{listing.address}</Text>
          <Text style={styles.price}>{formatVnd(Number(listing.price))}/tháng</Text>
          {promotion?.firstMonthRent != null && <Text style={styles.promotion}>
            {formatVnd(Number(promotion.firstMonthRent))} mỗi kỳ · {discountPeriodLabel(promotion.discountPeriods)} · {promotion.title}
          </Text>}
          <Text style={styles.secondary} numberOfLines={2}>
            {[listing.area ? listing.area + ' m²' : '', ...listing.amenities.slice(0, 3)].filter(Boolean).join(' · ')}
          </Text>
        </View>
      </Pressable>
      {canSave && <Pressable accessibilityRole="button" accessibilityLabel={favorite ? 'Bỏ lưu ' + listing.title : 'Lưu ' + listing.title}
        accessibilityState={{ selected: favorite, disabled: saving }} disabled={saving}
        onPress={() => void save(() => toggleFavorite(listing.roomId))} style={styles.favorite}>
        <SymbolView name={{ ios: favorite ? 'heart.fill' : 'heart', android: favorite ? 'favorite' : 'favorite_border',
          web: favorite ? 'favorite' : 'favorite_border' }} size={22} tintColor={favorite ? '#B42339' : '#0755B7'} />
      </Pressable>}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: '#FFFFFF', borderColor: '#DCE6F3', borderWidth: 1, borderRadius: 16, overflow: 'hidden' },
  photo: { width: '100%', height: 150, backgroundColor: '#EAF3FD' },
  placeholder: { height: 82, backgroundColor: '#EAF3FD', alignItems: 'center', justifyContent: 'center', gap: 5 },
  copy: { padding: 14, gap: 5 },
  title: { fontSize: 17, fontWeight: '800', color: '#163253' },
  secondary: { fontSize: 13, color: '#455D76' },
  price: { fontSize: 16, fontWeight: '800', color: '#0755B7' },
  promotion: { fontSize: 13, color: '#07544C', fontWeight: '700' },
  favorite: { position: 'absolute', right: 8, top: 8, height: 44, width: 44, alignItems: 'center', justifyContent: 'center',
    borderRadius: 22, backgroundColor: '#FFFFFF', borderColor: '#DCE6F3', borderWidth: 1 },
});
