import {
  useEffect,
  useRef,
  useState } from 'react';
import { FlatList,
  View,
  } from 'react-native';
import { Text,
  useThemeColor,
  TextInput,
} from '@/components/Themed';
import { Card, PrimaryButton } from '@/components/ui';
import { useBackendFeatures } from '@/components/FeatureAccess';
import { useRental } from '@/context/RentalContext';
import { backendUrl } from '@/lib/backend';
import type { User, Room } from '@/lib/types';
import { ROOM_STATUS_LABEL } from '@/lib/format';
import { router } from 'expo-router';

export default function Admin() {
  const s = useRental();
  const rentalMode = useBackendFeatures()?.roomRentalBilling === true;
  const { refreshUsers } = s;
  const allowed = s.currentUser?.role === 'admin';
  const [section, setSection] = useState<'users'|'rooms'>('users');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const lock = useRef(false);
  const [pending, setPending] = useState<{label:string; action:()=>Promise<void>}|null>(null);
  const color = useThemeColor({}, 'text');
  const backgroundColor = useThemeColor({}, 'card');
  useEffect(()=>{
    if (!allowed) return;
    refreshUsers().catch(()=>setError('Không tải được người dùng. Hãy thử tải lại.')).finally(()=>setLoading(false));
  },[allowed,refreshUsers]);
  const reload = async () => {
    setLoading(true);setError('');
    try { await Promise.all([s.refresh(),refreshUsers()]); }
    catch(e) {setError(e instanceof Error?e.message:'Không tải được dữ liệu.');}
    finally {setLoading(false);}
  };
  const confirm = async () => {
    if (!pending || lock.current) return;
    lock.current=true;setBusy(true);setError('');setMessage('');
    try {await pending.action();setPending(null);setMessage('Đã lưu thay đổi.');}
    catch(e) {setError(e instanceof Error?e.message:'Không lưu được thay đổi.');}
    finally {lock.current=false;setBusy(false);}
  };
  if (!s.ready) return <Text>Đang tải…</Text>;
  if (!allowed) return <Text>Bạn cần đăng nhập tài khoản quản trị viên để truy cập.</Text>;
  const term=query.trim().toLocaleLowerCase('vi');
  const users=s.adminUsers.filter(u=>`${u.fullName} ${u.username} ${u.phone}`.toLocaleLowerCase('vi').includes(term)&&(filter==='all'||(filter==='inactive'?u.disabled:!u.disabled)));
  const rooms=s.rooms.filter(r=>`${r.code} ${r.description}`.toLocaleLowerCase('vi').includes(term)&&(filter==='all'||(filter==='active'?r.listed:!r.listed)));
  const roles={admin:'Quản trị viên',host:'Chủ trọ',tenant:'Người thuê',viewer:'Người xem'};
  const rows: ({id:string;user:User;room:undefined}|{id:string;room:Room;user:undefined})[]= section==='users'?users.map(user=>({id:user.id,user,room:undefined})):rooms.map(room=>({id:room.id,room,user:undefined}));
  return <FlatList data={rows} keyExtractor={item=>item.id} refreshing={loading} onRefresh={()=>void reload()} contentContainerStyle={{padding:20,gap:16}} keyboardShouldPersistTaps="handled"
    ListHeaderComponent={<View style={{gap:16}}>
      <Text style={{fontSize:26,fontWeight:'bold'}}>Quản trị hệ thống</Text>
      <Text>{backendUrl?'Dữ liệu trên máy chủ':'Chế độ demo • Dữ liệu trên thiết bị'}</Text>
      <Card><Text>Tài khoản: {s.adminUsers.length} · Đã khóa: {s.adminUsers.filter(u=>u.disabled).length}</Text><Text>Khu trọ: {s.properties.length} · Phòng: {s.rooms.length}</Text><Text>Tin hiển thị: {s.rooms.filter(r=>r.listed).length}</Text>{!rentalMode && <Text>Hợp đồng đang thuê: {s.contracts.filter(c=>c.active).length}</Text>}<Text>Hóa đơn chưa thanh toán: {s.invoices.filter(i=>i.status!=='paid').length}</Text></Card>
      <Text>Quyền quản trị: xem tổng quan, khóa/mở khóa tài khoản và kiểm duyệt hiển thị bài đăng.</Text>
      <PrimaryButton title="Kiểm duyệt báo cáo và đánh giá" tone="ghost" onPress={() => router.push('/admin/moderation')} />
      <PrimaryButton title={loading?'Đang tải…':'Tải lại dữ liệu'} disabled={busy||loading} tone="ghost" onPress={()=>void reload()}/>
      <View style={{flexDirection:'row',gap:8}}>{(['users','rooms'] as const).map(k=><PrimaryButton key={k} title={k==='users'?'Người dùng':'Bài đăng'} tone={section===k?'primary':'ghost'} disabled={busy} onPress={()=>{setSection(k);setFilter('all');setQuery('');setPending(null);}}/>)}</View>
      <TextInput accessibilityLabel="Tìm kiếm" placeholder={section==='users'?'Tên, tài khoản hoặc số điện thoại':'Mã phòng hoặc mô tả'} placeholderTextColor={color} value={query} onChangeText={setQuery} style={{backgroundColor,color,padding:14,borderRadius:12,borderWidth:1,borderColor:color}}/>
      <View style={{flexDirection:'row',flexWrap:'wrap',gap:8}}>{['all','active','inactive'].map(k=><PrimaryButton key={k} title={k==='all'?'Tất cả':section==='users'?(k==='active'?'Hoạt động':'Đã khóa'):(k==='active'?'Hiển thị':'Đã ẩn')} tone={filter===k?'primary':'ghost'} onPress={()=>setFilter(k)}/>)}</View>
      {!!error&&<Text accessibilityRole="alert">{error}</Text>}{!!message&&<Text accessibilityLiveRegion="polite">{message}</Text>}
      {pending&&<Card><Text>{pending.label}</Text><PrimaryButton title={busy?'Đang lưu…':'Xác nhận'} disabled={busy} onPress={()=>void confirm()}/><PrimaryButton title="Hủy" tone="ghost" disabled={busy} onPress={()=>setPending(null)}/></Card>}
      <Text>{rows.length} kết quả</Text>
    </View>}
    ListEmptyComponent={<Text>{loading?'Đang tải…':'Không có kết quả phù hợp.'}</Text>}
    renderItem={({item})=>item.user?<Card><Text style={{fontWeight:'bold'}}>{item.user.fullName}</Text><Text>{item.user.username} · {roles[item.user.role]}</Text><Text>{item.user.phone||'Chưa có số điện thoại'} · {item.user.disabled?'Đã khóa':'Hoạt động'}</Text>
      {item.user.role==='admin'?<Text>Tài khoản quản trị được bảo vệ.</Text>:<PrimaryButton title={item.user.disabled?'Mở khóa':'Khóa đăng nhập'} tone={item.user.disabled?'primary':'danger'} disabled={busy||loading} onPress={()=>{const u=item.user;setPending({label:`${u.disabled?'Mở khóa':'Khóa'} tài khoản ${u.username}?`,action:()=>s.blockUser(u.id,!u.disabled)});setMessage('');}}/>}
    </Card>:item.room?<Card><Text style={{fontWeight:'bold'}}>{item.room.code} · {item.room.price.toLocaleString('vi-VN')} đ/tháng</Text><Text>{item.room.description}</Text><Text>{ROOM_STATUS_LABEL[item.room.status]} · {item.room.listed?'Đang hiển thị':'Đã ẩn'}</Text>
      <PrimaryButton title={item.room.listed?'Ẩn bài đăng':'Cho phép hiển thị'} disabled={busy||loading||(!item.room.listed&&item.room.status!=='vacant')} onPress={()=>{const r=item.room;setPending({label:`${r.listed?'Ẩn':'Hiển thị'} bài đăng phòng ${r.code}?`,action:()=>s.moderateRoom(r.id,!r.listed)});setMessage('');}}/>
      {!item.room.listed&&item.room.status!=='vacant'&&<Text>Chỉ hiển thị phòng đang trống.</Text>}
    </Card>:null}/>
}
