import { Redirect } from 'expo-router';
import { useRental } from '@/context/RentalContext';

// Mã xác thực cứng đã bị gỡ. Quyền chủ trọ chỉ được cấp qua xét duyệt máy chủ.
export default function HostVerifyScreen() {
  return <Redirect href={useRental().currentUser ? '/account' : '/auth/login'} />;
}
