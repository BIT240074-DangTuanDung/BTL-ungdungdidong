import { Redirect, router, useLocalSearchParams } from 'expo-router';
import MarketplaceExplore from '@/components/MarketplaceExplore';
import { PrimaryButton } from '@/components/ui';
import { useRental } from '@/context/RentalContext';
import { marketplaceEnabled } from '@/lib/marketplace';

export default function FindRoomScreen() {
  const signedIn = !!useRental().currentUser;
  const { q, filters, sort } = useLocalSearchParams<{ q?: string; filters?: string; sort?: string }>();
  if (!marketplaceEnabled) return <Redirect href={signedIn ? '/(tabs)' : '/auth/login'} />;
  return <MarketplaceExplore initialQuery={typeof q === 'string' ? q.trim().slice(0, 100) : ''}
    initialSort={sort === 'newest' ? 'newest' : 'price_asc'} initialFiltersOpen={filters === '1'}
    headerContent={!signedIn ? <PrimaryButton title="Đăng nhập" tone="ghost"
    onPress={() => router.navigate('/auth/login')} /> : undefined} />;
}
