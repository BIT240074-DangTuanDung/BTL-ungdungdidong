import {
  ActivityIndicator, Pressable, View,
} from 'react-native';
import { Text } from '@/components/Themed';
import { PrimaryButton } from '@/components/ui';
import { ActionFeedback } from '@/components/ActionFeedback';
import { FeatureAccess, useBackendFeatures } from '@/components/FeatureAccess';
import { backendUrl, configurationError } from '@/lib/backend';
import { marketplaceEnabled } from '@/lib/marketplace';
import { stackBackDestination, stackPredecessor } from '@/lib/navigation';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider, router, useNavigationContainerRef, type ErrorBoundaryProps } from 'expo-router';
import { useFonts } from 'expo-font';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect, useState } from 'react';
import 'react-native-reanimated';

import { useColorScheme } from '@/components/useColorScheme';
import Colors from '@/constants/Colors';
import { RentalProvider, useRental } from '@/context/RentalContext';

export function ErrorBoundary({ retry }: ErrorBoundaryProps) {
  return <View style={{ flex: 1, justifyContent: 'center', padding: 24, gap: 16 }}>
    <Text accessibilityRole="alert">Chưa mở được màn hình này. Vui lòng thử lại.</Text>
    <PrimaryButton title="Thử lại" onPress={() => void retry()} />
  </View>;
}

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

  if (configurationError) return <View style={{ flex: 1, justifyContent: 'center', padding: 24 }}>
    <Text accessibilityRole="alert">{configurationError}</Text>
  </View>;
  if (!backendUrl && !demoChosen) return <View style={{flex:1,justifyContent:"center",padding:24,gap:16,backgroundColor:"white"}}><Text style={{fontSize:24,color:"black"}}>Chưa kết nối máy chủ</Text><Text style={{color:"black"}}>Liên hệ người quản trị để thiết lập kết nối. Bạn có thể chọn chế độ dùng thử, dữ liệu chỉ lưu trên thiết bị.</Text><PrimaryButton title="Dùng thử trên thiết bị" onPress={()=>setDemoChosen(true)}/></View>;

  return (
    <RentalProvider>
      <FeatureAccess><RootLayoutNav /></FeatureAccess>
    </RentalProvider>
  );
}

function RootLayoutNav() {
  const colorScheme = useColorScheme();
  const navigationRef = useNavigationContainerRef();
  const { currentUser, ready, sessionError, retrySession } = useRental();
  const isHost = currentUser?.role === 'host';
  const features = useBackendFeatures();
  const referralPrograms = features?.referralPrograms === true;
  const rentalMode = features?.roomRentalBilling !== false;
  const roleRedirect = currentUser ? '/(tabs)' : '/auth/login';

  if (!ready || sessionError) {
    return <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24, gap: 16, backgroundColor: '#F5F9FF' }}>
      {sessionError ? <>
        <Text accessibilityRole="header" style={{ color: '#0752B5', fontSize: 22, textAlign: 'center' }}>Chưa xác minh được phiên đăng nhập</Text>
        <Text accessibilityRole="alert" style={{ color: '#263B55', textAlign: 'center' }}>{sessionError}</Text>
        <PrimaryButton title="Thử lại" onPress={retrySession} />
      </> : <>
        <ActivityIndicator color="#0866D9" accessibilityLabel="Đang kiểm tra phiên đăng nhập" />
        <Text style={{ color: '#263B55' }}>Đang kiểm tra phiên đăng nhập…</Text>
      </>}
    </View>;
  }

  return (
    <ThemeProvider value={{ ...(colorScheme === 'dark' ? DarkTheme : DefaultTheme), colors: { ...(colorScheme === 'dark' ? DarkTheme.colors : DefaultTheme.colors), background: Colors[colorScheme].background, card: Colors[colorScheme].card, text: Colors[colorScheme].text, primary: Colors[colorScheme].tint, border: Colors[colorScheme].border } }}>
      {!backendUrl && <View style={{padding:8,backgroundColor:"#FFF4CC"}}><Text style={{color:"#493B00",textAlign:"center"}}>Dùng thử · Dữ liệu chỉ lưu trên thiết bị</Text></View>}
      <Stack screenOptions={({ navigation, route }) => {
        const fallback = stackBackDestination(route.name, currentUser?.role, marketplaceEnabled);
        const publicDetail = fallback === '/find-room';
        return {
          title: 'TroHome', headerShadowVisible: false, headerTintColor: Colors[colorScheme].text,
          headerBackButtonDisplayMode: 'minimal', headerBackTitle: 'Quay lại',
          ...(fallback ? {
            headerBackVisible: false,
            headerLeft: () => {
              return <Pressable accessibilityRole="button" accessibilityLabel="Quay lại"
                onPress={() => {
                  const root = navigationRef.getRootState();
                  const layout = root?.routes.find(item => item.state?.routes.some(child => child.key === route.key));
                  const live = layout?.state ?? root;
                  if (stackPredecessor(live, route.key, !!currentUser, publicDetail)) navigation.goBack();
                  else router.dismissTo(fallback);
                }}
                style={{ minHeight: 44, justifyContent: 'center', paddingRight: 8 }}>
                <Text style={{ color: Colors[colorScheme].tint }}>‹ Quay lại</Text>
              </Pressable>;
            },
          } : {}),
        };
      }}>
        <Stack.Protected guard={!currentUser} redirectTo="/(tabs)">
          <Stack.Screen name="auth/login" options={{ title: 'Đăng nhập', headerShown: false }} />
          <Stack.Screen name="auth/welcome" options={{ title: 'Chào mừng', headerShown: false }} />
          <Stack.Screen name="auth/role" options={{ title: 'Chọn vai trò' }} />
          <Stack.Screen name="auth/register" options={{ title: 'Đăng ký', presentation: 'modal' }} />
          <Stack.Screen name="auth/forgot-password" options={{ title: 'Quên mật khẩu' }} />
        </Stack.Protected>
        <Stack.Screen name="find-room" options={{ title: 'Tìm phòng' }} />
        <Stack.Screen name="landlord/[id]" options={{ title: 'Thông tin chủ trọ' }} />
        <Stack.Screen name="listing/[id]" options={{ title: 'Chi tiết phòng trọ' }} />
        <Stack.Screen name="advertisement/[id]" options={{ title: 'Giới thiệu khu trọ' }} />
        <Stack.Screen name="public-property/[id]" options={{ title: 'Hồ sơ công khai khu trọ' }} />
        <Stack.Screen name="inquiry-request" options={{ title: 'Gửi yêu cầu thuê' }} />
        <Stack.Screen name="auth/invitation" options={{ title: 'Phòng đang thuê' }} />
        <Stack.Screen name="auth/reset-password" options={{ title: 'Đặt mật khẩu mới' }} />
        <Stack.Screen name="auth/verify-email" options={{ title: 'Xác minh email' }} />
        <Stack.Screen name="auth/host-verify" options={{ title: 'Xác minh chủ trọ', headerShown: false }} />
        <Stack.Screen name="auth/deposit" options={{ title: 'Tiền cọc', headerShown: false }} />
        <Stack.Screen name="+not-found" options={{ title: 'Không tìm thấy' }} />
        <Stack.Protected guard={!!currentUser} redirectTo="/auth/login">
          <Stack.Screen name="(tabs)" options={{ title: 'Trang chủ', headerShown: false }} />
          <Stack.Screen name="account" options={{ title: 'Thông tin tài khoản' }} />
          <Stack.Screen name="room/[id]" options={{ title: 'Chi tiết phòng' }} />
          <Stack.Screen name="my-room/[id]" options={{ title: 'Phòng trọ của tôi' }} />
          <Stack.Screen name="notifications" options={{ title: 'Thông báo' }} />
          <Stack.Screen name="payments" options={{title:"Lịch sử thanh toán"}} />
          <Stack.Screen name="requests" options={{title:"Yêu cầu thuê phòng"}} />
          <Stack.Protected guard={!rentalMode} redirectTo={roleRedirect}>
            <Stack.Screen name="contract/[id]" options={{ title: 'Chi tiết hợp đồng' }} />
          </Stack.Protected>
          <Stack.Screen name="invoice/[id]" options={{ title: 'Chi tiết hóa đơn' }} />
          <Stack.Screen name="repairs" options={{ title: 'Yêu cầu sửa chữa' }} />
          <Stack.Screen name="viewings" options={{ title: 'Lịch xem phòng' }} />
          <Stack.Protected guard={currentUser?.role === 'tenant' && referralPrograms} redirectTo={roleRedirect}>
            <Stack.Screen name="referrals" options={{ title: 'Mã giới thiệu và hoa hồng' }} />
          </Stack.Protected>
          <Stack.Protected guard={isHost} redirectTo={roleRedirect}>
            <Stack.Screen name="advertisement-contact/[id]" options={{ title: 'Thông tin giới thiệu' }} />
            <Stack.Screen name="management" options={{ title: 'Tổng quan quản lý' }} />
            <Stack.Screen name="landlord-listings" options={{ title: 'Phòng đang cho thuê' }} />
            <Stack.Screen name="landlord-public-profile" options={{ title: 'Hồ sơ công khai' }} />
            <Stack.Screen name="landlord-campaigns" options={{ title: 'Quảng cáo và khuyến mãi' }} />
            <Stack.Protected guard={referralPrograms} redirectTo={roleRedirect}>
              <Stack.Screen name="landlord-referrals" options={{ title: 'Quản lý giới thiệu' }} />
            </Stack.Protected>
            <Stack.Screen name="properties" options={{ title: 'Quản lý khu trọ' }} />
            <Stack.Screen name="tenants" options={{ title: 'Quản lý người thuê' }} />
            <Stack.Screen name="room/new" options={{ title: 'Thêm phòng', presentation: 'modal' }} />
            <Stack.Screen name="tenant/[id]" options={{ title: 'Chi tiết người thuê' }} />
            <Stack.Screen name="tenant/new" options={{ title: 'Thêm khách thuê', presentation: 'modal' }} />
            <Stack.Protected guard={!rentalMode} redirectTo={roleRedirect}>
              <Stack.Screen name="contract/new" options={{ title: 'Lập hợp đồng', presentation: 'modal' }} />
            </Stack.Protected>
            <Stack.Protected guard={rentalMode} redirectTo={roleRedirect}>
              <Stack.Screen name="rental/[id]" options={{ title: 'Hồ sơ thuê phòng' }} />
            </Stack.Protected>
            <Stack.Screen name="invoice/new" options={{ title: 'Tạo hóa đơn', presentation: 'modal' }} />
          </Stack.Protected>
          <Stack.Protected guard={currentUser?.role === 'admin' && !marketplaceEnabled} redirectTo={roleRedirect}>
            <Stack.Screen name="admin" options={{ title: 'Quản trị hệ thống' }} />
            <Stack.Screen name="admin/moderation" options={{ title: 'Kiểm duyệt' }} />
          </Stack.Protected>
        </Stack.Protected>
      </Stack>
      <ActionFeedback />
    </ThemeProvider>
  );
}

