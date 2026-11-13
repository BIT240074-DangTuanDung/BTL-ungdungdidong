import {
  View,
} from 'react-native';
import { Text } from '@/components/Themed';
import { PrimaryButton } from '@/components/ui';
import { backendUrl } from '@/lib/backend';
import { marketplaceEnabled } from '@/lib/marketplace';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider, router, useSegments } from 'expo-router';
import { useFonts } from 'expo-font';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect, useState } from 'react';
import 'react-native-reanimated';

import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import { RentalProvider, useRental } from '@/context/RentalContext';

export { ErrorBoundary } from 'expo-router';

export const unstable_settings = {
  anchor: '(tabs)',
};

SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const [demoChosen,setDemoChosen] = useState(process.env.EXPO_PUBLIC_DEMO_MODE === "true");
  const [loaded, error] = useFonts([
    {
      fontFamily: 'Roboto',
      fontDefinitions: [
        { path: require('../../assets/fonts/Roboto_400Regular.ttf'), weight: 400 },
        { path: require('../../assets/fonts/Roboto_500Medium.ttf'), weight: 500 },
        { path: require('../../assets/fonts/Roboto_600SemiBold.ttf'), weight: 600 },
        { path: require('../../assets/fonts/Roboto_700Bold.ttf'), weight: 700 },
      ],
    },
  ]);

  useEffect(() => {
    if (error) throw error;
  }, [error]);

  useEffect(() => {
    if (loaded) {
      SplashScreen.hideAsync();
    }
  }, [loaded]);

  if (!loaded) {
    return null;
  }

  if (!backendUrl && !demoChosen) return <View style={{flex:1,justifyContent:"center",padding:24,gap:16,backgroundColor:"white"}}><Text style={{fontSize:24,color:"black"}}>Chưa kết nối máy chủ</Text><Text style={{color:"black"}}>Cấu hình EXPO_PUBLIC_API_URL để sử dụng dữ liệu thật. Bạn cũng có thể chọn chế độ demo, dữ liệu chỉ lưu trên thiết bị.</Text><PrimaryButton title="Dùng thử demo trên thiết bị" onPress={()=>setDemoChosen(true)}/></View>;

  return (
    <RentalProvider>
      <RootLayoutNav />
    </RentalProvider>
  );
}

function RootLayoutNav() {
  const colorScheme = useColorScheme();
  const store = useRental();
  const segments = useSegments();

  useEffect(() => {
    if (!store.ready) return;

    const inAuthGroup = segments[0] === 'auth';
    const route = segments.join('/');
    if (marketplaceEnabled && route.startsWith('admin')) { router.replace('/profile'); return; }
    const hostOnly = ['management','landlord-listings','properties','revenue','room/new','contract/new','invoice/new','tenant/new'].includes(route);
    const protectedRoute = hostOnly || route.startsWith('admin') || ['account','contracts','requests','repairs','viewings','notifications','payments'].includes(route);
    if (protectedRoute && !store.currentUser) {router.replace('/auth/login');return;}
    if ((hostOnly && store.currentUser?.role !== 'host') || (route.startsWith('admin') && store.currentUser?.role !== 'admin')) {router.replace('/profile');return;}

    // Nếu chưa đăng nhập và không phải đang xem trọ (viewer)
    // Thực tế: Người xem trọ (viewer) không cần đăng nhập.
    // Nhưng yêu cầu là Người thuê phải đăng ký/đăng nhập.

    // Chưa đăng nhập thì chỉ hiện màn đăng nhập / đăng ký.
    if (!store.currentUser && !inAuthGroup && !['listing', 'landlord', 'room', 'inquiry-request'].includes(segments[0])) {
      router.replace('/auth/login');
    }
  }, [store.currentUser, store.userRole, store.ready, segments]);

  return (
    <ThemeProvider value={{ ...(colorScheme === 'dark' ? DarkTheme : DefaultTheme), colors: { ...(colorScheme === 'dark' ? DarkTheme.colors : DefaultTheme.colors), background: Colors[colorScheme].background, card: Colors[colorScheme].card, text: Colors[colorScheme].text, primary: Colors[colorScheme].tint, border: Colors[colorScheme].border } }}>
      {!backendUrl && <View style={{padding:8,backgroundColor:"#FFF4CC"}}><Text style={{color:"#493B00",textAlign:"center"}}>DEMO · Dữ liệu chỉ lưu trên thiết bị</Text></View>}
      <Stack screenOptions={{ headerShadowVisible: false, headerTintColor: Colors[colorScheme].text }}>
        <Stack.Screen name="auth/welcome" options={{ headerShown: false }} />
        <Stack.Screen name="account" options={{ title: 'Thông tin tài khoản' }} />
        <Stack.Screen name="admin/moderation" options={{ title: 'Kiểm duyệt' }} />
        <Stack.Screen name="notifications" options={{title:"Nhắc việc"}} />
        <Stack.Screen name="payments" options={{title:"Lịch sử thanh toán"}} />
        <Stack.Screen name="requests" options={{title:"Yêu cầu thuê phòng"}} />
        <Stack.Screen name="inquiry-request" options={{title:"Gửi yêu cầu thuê"}} />
        <Stack.Screen name="contracts" options={{ title: 'Hợp đồng thuê' }} />
        <Stack.Screen name="revenue" options={{ title: 'Thống kê doanh thu' }} />
        <Stack.Screen name="auth/role" options={{ title: 'Chọn vai trò' }} />
        <Stack.Screen name="auth/invitation" options={{ title: 'Phòng đang thuê' }} />
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="auth/login" options={{ title: 'Đăng nhập', headerShown: false }} />
        <Stack.Screen name="auth/register" options={{ title: 'Đăng ký', presentation: 'modal' }} />
        <Stack.Screen name="auth/forgot-password" options={{ title: 'Quên mật khẩu' }} />
        <Stack.Screen name="auth/reset-password" options={{ title: 'Đặt mật khẩu mới' }} />
        <Stack.Screen name="auth/verify-email" options={{ title: 'Xác minh email' }} />
        <Stack.Screen name="room/[id]" options={{ headerShown: false }} />
        <Stack.Screen name="room/new" options={{ title: 'Thêm phòng', presentation: 'modal' }} />
        <Stack.Screen name="tenant/[id]" options={{ title: 'Khách thuê' }} />
        <Stack.Screen name="tenant/new" options={{ title: 'Thêm khách thuê', presentation: 'modal' }} />
        <Stack.Screen name="contract/new" options={{ title: 'Lập hợp đồng thuê', presentation: 'modal' }} />
        <Stack.Screen name="invoice/new" options={{ title: 'Tạo hóa đơn', presentation: 'modal' }} />
        <Stack.Screen name="invoice/[id]" options={{ title: 'Hóa đơn' }} />
      </Stack>
    </ThemeProvider>
  );
}

