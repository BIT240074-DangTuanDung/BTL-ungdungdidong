import { actionAlert } from '@/lib/action-feedback';
import {
  router } from 'expo-router';
import { Linking,
  ScrollView,
} from 'react-native';
import { Text, View } from '@/components/Themed';
import { hub, MenuRow } from '@/components/RoomHub';
import { useRental } from '@/context/RentalContext';
import { appBuild, appEnvironment, backendUrl, request, type BackendHealth } from '@/lib/backend';
import { marketplaceEnabled } from '@/lib/marketplace';
import { useBackendFeatures } from '@/components/FeatureAccess';
import { useState } from 'react';
export default function Profile() {
 const store = useRental();
 const features = useBackendFeatures();
 const adminUrl = process.env.EXPO_PUBLIC_ADMIN_URL;
 const [syncError, setSyncError] = useState('');
 const [diagnostics, setDiagnostics] = useState<BackendHealth | 'loading' | 'unavailable'>();
 const showDiagnostics = async () => {
  setDiagnostics('loading');
  try { setDiagnostics(await request<BackendHealth>('/health')); }
  catch { setDiagnostics('unavailable'); }
 };
 const sync = async () => { if (!backendUrl) { actionAlert('Chế độ demo', 'Dữ liệu demo được lưu trên thiết bị; không có máy chủ để đồng bộ.'); return; } setSyncError(''); try { await store.refresh(); actionAlert('Đã đồng bộ', 'Danh sách dữ liệu mới nhất đã được tải.'); } catch (error) { setSyncError(error instanceof Error ? error.message : 'Kiểm tra kết nối rồi thử lại.'); } };
 return <ScrollView contentContainerStyle={hub.page}>
  <View style={{alignItems:'center',gap:10,paddingVertical:24}}><Text style={{fontSize:64,color:'#9BAEC8'}}>●</Text><Text style={hub.title}>{store.currentUser?.fullName ?? 'Khách ghé thăm'}</Text><Text style={hub.subtitle}>{store.currentUser?.username ?? 'Đăng nhập để quản lý tài khoản'}</Text><Text style={hub.subtitle}>{store.currentUser?.phone}</Text></View>
  {store.currentUser && <Text style={hub.subtitle}>Vai trò: {{admin:'Quản trị viên',host:'Chủ trọ',tenant:'Người thuê',viewer:'Người xem'}[store.currentUser.role]}</Text>}
  {store.currentUser?.role === 'admin' && (adminUrl ? <MenuRow title="Website quản trị" icon="◎" onPress={() => void Linking.openURL(adminUrl).catch(() => actionAlert('Không mở được website quản trị'))}/>
    : <Text style={hub.subtitle}>Địa chỉ Admin Web chưa được cấu hình cho ứng dụng.</Text>)}
  {store.currentUser && <MenuRow title="Thông tin tài khoản" icon="●" onPress={() => router.push('/account' as never)}/>}
  {backendUrl && (store.currentUser?.role === 'host' || store.currentUser?.role === 'tenant') && <MenuRow title={store.currentUser.role === 'host' ? 'Đối chiếu / xác nhận tiền mặt' : 'Lịch sử thanh toán'} icon="₫" href="/payments"/>}
  {backendUrl && store.currentUser?.role === 'tenant' && <MenuRow title="Phòng đang thuê / Nhập mã mời" icon="⌂" onPress={() => router.push('/auth/invitation')} />}
  <MenuRow title="Thông báo" icon="●" href="/notifications" />
  <MenuRow title="Theo dõi sửa chữa" icon="⚒" onPress={() => router.push('/repairs' as never)}/>
  {store.userRole === 'host' && <MenuRow title="Quản lý khu trọ" icon="⌂" onPress={() => router.push('/properties' as never)}/>}
  {store.userRole === 'host' && marketplaceEnabled && <><MenuRow title="Tổng quan quản lý" icon="▤" onPress={() => router.push('/management' as never)}/><MenuRow title="Phòng đang cho thuê" icon="▣" onPress={() => router.push('/landlord-listings' as never)}/></>}
  {store.userRole === 'host' && features?.campaigns && <MenuRow title="Quảng cáo và khuyến mãi" icon="◇" href="/landlord-campaigns" />}
  {store.userRole === 'host' && marketplaceEnabled && <MenuRow title="Hồ sơ công khai" icon="◎" href="/landlord-public-profile" />}
  {features?.referralPrograms && store.currentUser?.role === 'host' && <MenuRow title="Quản lý giới thiệu và hoa hồng" icon="₫" href="/landlord-referrals" />}
  {features?.referralPrograms && store.currentUser?.role === 'tenant' && <MenuRow title="Mã giới thiệu và hoa hồng" icon="₫" href="/referrals" />}
  {marketplaceEnabled && <MenuRow title="Tìm nơi ở phù hợp" icon="⌂" href="/find-room" />}
  {syncError ? <Text accessibilityRole="alert">{syncError}</Text> : null}
  <MenuRow title={syncError ? 'Thử lại' : 'Đồng bộ dữ liệu'} icon="↻" onPress={() => { void sync(); }}/>
  {backendUrl && <MenuRow title="Thông tin ứng dụng" icon="ⓘ" onPress={() => void showDiagnostics()} />}
  {diagnostics && <View style={{ gap: 5, padding: 10 }}>
    <Text>Môi trường ứng dụng · {appEnvironment === 'qa' ? 'QA' : appEnvironment === 'main' ? 'Bản chính' : 'Phát triển'}</Text>
    <Text>API · {backendUrl}</Text>
    <Text>Bản Mobile · {appBuild?.slice(0, 12) ?? 'Chưa có mã bản dựng'}</Text>
    {typeof diagnostics === 'object' ? <>
      <Text>Máy chủ · {diagnostics.environment === 'qa' ? 'QA' : diagnostics.environment === 'main' ? 'Bản chính' : 'Chưa công bố môi trường'}</Text>
      <Text>Bản Backend · {diagnostics.build?.slice(0, 12) ?? diagnostics.apiRevision ?? 'Chưa công bố'}</Text>
      <Text>Quảng cáo · {diagnostics.features?.campaigns ? 'Đang bật' : 'Đang tắt'}</Text>
    </> : <Text>{diagnostics === 'loading' ? 'Đang kiểm tra máy chủ…' : 'Chưa xác minh được máy chủ.'}</Text>}
  </View>}
  <MenuRow title={store.userRole === 'host' ? 'Yêu cầu thuê đã nhận' : 'Yêu cầu thuê đã gửi'} icon="✉" href="/requests"/>
  {store.userRole === 'host' && <MenuRow title="Quản lý hóa đơn" icon="▣" href="/invoices"/>}
  <MenuRow title="Đăng xuất" icon="↪" onPress={() => { void store.logout(); }} />
 </ScrollView>;
}
