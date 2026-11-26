import {
  Link,
  Stack } from 'expo-router';
import { StyleSheet,
} from 'react-native';

import { Text, View } from '@/components/Themed';
import { useRental } from '@/context/RentalContext';
import { marketplaceEnabled } from '@/lib/marketplace';

export default function NotFoundScreen() {
  const signedIn = !!useRental().currentUser;
  return (
    <>
      <Stack.Screen options={{ title: 'Không tìm thấy' }} />
      <View style={styles.container}>
        <Text style={styles.title}>Màn hình này không tồn tại.</Text>
        <Link replace href={signedIn ? '/(tabs)' : marketplaceEnabled ? '/find-room' : '/auth/login'} style={styles.link}>
          <Text style={styles.linkText}>{signedIn ? 'Về trang chủ' : marketplaceEnabled ? 'Tìm phòng' : 'Về đăng nhập'}</Text>
        </Link>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  title: {
    fontSize: 20,
    fontWeight: 'bold',
  },
  link: {
    marginTop: 15,
    paddingVertical: 15,
  },
  linkText: {
    fontSize: 14,
    color: '#0F766E',
  },
});
