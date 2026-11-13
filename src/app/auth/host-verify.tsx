import { Redirect } from 'expo-router';

// Mã xác thực cứng đã bị gỡ. Quyền chủ trọ chỉ được cấp qua xét duyệt máy chủ.
export default function HostVerifyScreen() {
  return <Redirect href="/auth/login" />;
}
