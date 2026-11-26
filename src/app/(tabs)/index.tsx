import { Redirect } from 'expo-router';
import Home, { HostDashboard } from '@/components/HomeScreens';
import MarketplaceExplore from '@/components/MarketplaceExplore';
import { marketplaceEnabled } from '@/lib/marketplace';
import { useRental } from '@/context/RentalContext';
import TenantHomeScreen from '@/components/TenantHomeScreen';
export default function Index() {
  const { userRole } = useRental();
  if (userRole === 'admin') return <Redirect href="/profile" />;
  if (userRole === 'host') return <HostDashboard />;
  if (marketplaceEnabled && userRole === 'tenant') return <TenantHomeScreen />;
  return marketplaceEnabled ? <MarketplaceExplore /> : <Home />;
}
