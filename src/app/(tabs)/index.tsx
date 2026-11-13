import Home from '@/components/HomeScreens';
import MarketplaceExplore from '@/components/MarketplaceExplore';
import { marketplaceEnabled } from '@/lib/marketplace';
import { useRental } from '@/context/RentalContext';
import { TenantRentalSummary } from '@/components/TenantRentalSummary';
export default function Index() {
  const { userRole } = useRental();
  return marketplaceEnabled ? <MarketplaceExplore headerContent={userRole === 'tenant' ? <TenantRentalSummary/> : undefined}/> : <Home/>;
}
