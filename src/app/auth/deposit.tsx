import { Redirect } from 'expo-router';

// Tiền cọc tạm thời bị tắt; giữ route để các đường dẫn cũ không bị lỗi.
export default function DepositScreen() {
  return <Redirect href="/(tabs)" />;
}
