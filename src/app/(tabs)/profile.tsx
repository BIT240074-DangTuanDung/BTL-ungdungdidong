import {
  router } from 'expo-router';
import { Alert,
  Linking,
  ScrollView,
} from 'react-native';
import { Text, View } from '@/components/Themed';
import { hub, MenuRow } from '@/components/RoomHub';
import { useRental } from '@/context/RentalContext';
import { backendUrl } from '@/lib/backend';
import { marketplaceEnabled } from '@/lib/marketplace';
export default function Profile() {
 const store = useRental();
 const sync = async () => { if (!backendUrl) { Alert.alert('Chế độ demo', 'Dữ liệu demo được lưu trên thiết bị; không có máy chủ để đồng bộ.'); return; } try { await store.refresh(); Alert.alert('Đã đồng bộ', 'Danh sách dữ liệu mới nhất đã được tải.'); } catch (error) { Alert.alert('Chưa đồng bộ được', error instanceof Error ? error.message : 'Kiểm tra kết nối rồi thử lại.'); } };
 return <ScrollView contentContainerStyle={hub.page}>
  <View style={{alignItems:'center',gap:10,paddingVertical:24}}><Text style={{fontSize:64,color:'#9BAEC8'}}>●</Text><Text style={hub.title}>{store.currentUser?.fullName ?? 'Khách ghé thăm'}</Text><Text style={hub.subtitle}>{store.currentUser?.username ?? 'Đăng nhập để quản lý tài khoản'}</Text><Text style={hub.subtitle}>{store.currentUser?.phone}</Text></View>
  {store.currentUser && <Text style={hub.subtitle}>Vai trò: {{admin:'Quản trị viên',host:'Chủ trọ',tenant:'Người thuê',viewer:'Người xem'}[store.currentUser.role]}</Text>}
  {store.currentUser?.role === 'admin' && <MenuRow title="Website quản trị" icon="◎" onPress={() => void Linking.openURL(process.env.EXPO_PUBLIC_ADMIN_URL || 'http://localhost:5173').catch(() => Alert.alert('Không mở được website quản trị'))}/>}
  {store.currentUser && <MenuRow title="Thông tin tài khoản" icon="●" onPress={() => router.push('/account' as never)}/>}
  {backendUrl && (store.currentUser?.role === 'host' || store.currentUser?.role === 'tenant') && <MenuRow title={store.currentUser.role === 'host' ? 'Đối chiếu / xác nhận tiền mặt' : 'Lịch sử thanh toán'} icon="₫" href="/payments"/>}
  {backendUrl && store.currentUser?.role === 'tenant' && <MenuRow title="Phòng đang thuê / Nhập mã mời" icon="⌂" onPress={() => router.push('/auth/invitation')} />}
  <MenuRow title="Theo dõi sửa chữa" icon="⚒" onPress={() => router.push('/repairs' as never)}/>
  {store.userRole === 'host' && <MenuRow title="Quản lý khu trọ" icon="⌂" onPress={() => router.push('/properties' as never)}/>}
  {store.userRole === 'host' && marketplaceEnabled && <><MenuRow title="Tổng quan quản lý" icon="▤" onPress={() => router.push('/management' as never)}/><MenuRow title="Tin đăng của tôi" icon="▣" onPress={() => router.push('/landlord-listings' as never)}/></>}
  <MenuRow title="Đồng bộ dữ liệu" icon="↻" onPress={() => { void sync(); }}/>
  <MenuRow title={store.userRole === 'host' ? 'Yêu cầu thuê đã nhận' : 'Yêu cầu thuê đã gửi'} icon="✉" href="/requests"/>
  {store.userRole === 'host' && <MenuRow title="Quản lý hóa đơn" icon="▣" href="/invoices"/>}
  <MenuRow title={store.currentUser?'Đăng xuất':'Đăng nhập'} icon="↪" onPress={()=>{if(store.currentUser)store.logout();router.replace('/auth/login');}}/>
 </ScrollView>;
}
