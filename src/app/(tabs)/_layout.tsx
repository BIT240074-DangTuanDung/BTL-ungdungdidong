import { SymbolView } from 'expo-symbols';
import { Tabs, router } from 'expo-router';
import { useState } from 'react';
import { Pressable } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import Colors from '@/constants/Colors';
import { Text, View } from '@/components/Themed';
import { PrimaryButton } from '@/components/ui';
import { useClientOnlyValue } from '@/components/useClientOnlyValue';
import { useColorScheme } from '@/components/useColorScheme';
import { useRental } from '@/context/RentalContext';
import { useBackendFeatures } from '@/components/FeatureAccess';

// Host shortcuts still navigate here, so hide only the buttons, not the routes.
const hostShortcutTab = {
  tabBarButton: () => null,
  tabBarItemStyle: { display: 'none' as const },
};

const shortcutBack = () => <Pressable accessibilityRole="button" accessibilityLabel="Quay lại"
  style={{ minHeight: 44, paddingHorizontal: 16, justifyContent: 'center' }}
  onPress={() => router.canGoBack() ? router.back() : router.navigate('/(tabs)')}>
  <Text style={{ fontWeight: '700' }}>‹ Quay lại</Text>
</Pressable>;

export default function TabLayout() {
  const colorScheme = useColorScheme();
  const { userRole, dataError, refresh } = useRental();
  const isHost = userRole === 'host';
  const rentalMode = useBackendFeatures()?.roomRentalBilling !== false;
  const hasTenantTabs = userRole === 'tenant' || userRole === 'viewer';
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState('');

  async function retryData() {
    if (retrying) return;
    setRetrying(true);
    setRetryError('');
    try {
      await refresh();
    } catch (error) {
      setRetryError(error instanceof Error ? error.message : 'Chưa tải lại được dữ liệu.');
    } finally {
      setRetrying(false);
    }
  }

  return (
    <>
    {dataError ? <SafeAreaView edges={['top']}>
      <View style={{ padding: 12, gap: 8 }}>
        <Text accessibilityRole="alert">{retryError || dataError}</Text>
        <PrimaryButton title={retrying ? 'Đang tải…' : 'Thử lại'} tone="ghost" disabled={retrying} onPress={() => void retryData()} />
      </View>
    </SafeAreaView> : null}
    <Tabs backBehavior="history"
      screenOptions={{
        tabBarActiveTintColor: Colors[colorScheme].tint,
        headerShown: useClientOnlyValue(false, true),
        tabBarStyle: { backgroundColor: Colors[colorScheme].card, borderTopColor: Colors[colorScheme].border,  paddingTop: 8 },
        tabBarActiveBackgroundColor: Colors[colorScheme].chip,
        tabBarItemStyle: { borderRadius: 16, marginHorizontal: 3 },
        tabBarLabelStyle: { fontSize: 11, fontWeight: '700' },
        headerShadowVisible: false,
        headerTitleStyle: { fontWeight: '800' },
        headerStyle: { backgroundColor: Colors[colorScheme].card },
        headerTintColor: Colors[colorScheme].text,
      }}>
      <Tabs.Screen
        name="index"
        options={{
          title: 'Trang chủ',
          tabBarIcon: ({ color }) => (
            <SymbolView
              name={{ ios: 'house.fill', android: 'home', web: 'home' }}
              tintColor={color}
              size={26}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="rooms"
        options={{
          title: 'Phòng trọ',
          href: isHost ? undefined : null,
          tabBarIcon: ({ color }) => (
            <SymbolView
              name={{ ios: 'door.left.hand.closed', android: 'meeting_room', web: 'meeting_room' }}
              tintColor={color}
              size={26}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="explore"
        options={{
          title: 'Tìm kiếm',
          ...hostShortcutTab,
          headerLeft: shortcutBack,
          tabBarIcon: ({ color }) => (
            <SymbolView
              name={{ ios: 'magnifyingglass', android: 'search', web: 'search' }}
              tintColor={color}
              size={26}
            />
          ),
        }}
      />
      <Tabs.Screen
        name="invoices"
        options={{
          ...(isHost ? hostShortcutTab : { href: hasTenantTabs ? undefined : null }),
          ...(isHost ? { headerLeft: shortcutBack } : {}),
          title: 'Hóa đơn',
          tabBarIcon: ({ color }) => (
            <SymbolView
              name={{ ios: 'doc.text.fill', android: 'receipt_long', web: 'receipt_long' }}
              tintColor={color}
              size={26}
            />
          ),
        }}
      />
      <Tabs.Screen name="favorites" options={{ title: "Yêu thích", href: hasTenantTabs ? undefined : null, tabBarIcon: ({color}) => <SymbolView name={{ios:"heart",android:"favorite",web:"favorite"}} tintColor={color} size={24}/> }} />
      <Tabs.Protected guard={!rentalMode}>
        <Tabs.Screen name="contracts" options={{ title: isHost ? 'Hợp đồng theo khu trọ' : 'Hợp đồng của tôi', tabBarLabel: 'Hợp đồng', ...(isHost ? { ...hostShortcutTab, headerLeft: shortcutBack } : { href: userRole === 'tenant' ? undefined : null }), tabBarIcon: ({color}) => <SymbolView name={{ios:'doc.text.fill',android:'description',web:'description'}} tintColor={color} size={24}/> }} />
      </Tabs.Protected>
      <Tabs.Screen name="revenue" options={{ title: 'Thống kê doanh thu', tabBarLabel: 'Thống kê', href: isHost ? undefined : null, tabBarIcon: ({color}) => <SymbolView name={{ios:'chart.bar.fill',android:'bar_chart',web:'bar_chart'}} tintColor={color} size={24}/> }} />
      <Tabs.Screen name="profile" options={{ title: 'Tài khoản', tabBarIcon: ({color}) => <SymbolView name={{ios:"person",android:"person",web:"person"}} tintColor={color} size={24}/> }} />
    </Tabs>
    </>
  );
}
