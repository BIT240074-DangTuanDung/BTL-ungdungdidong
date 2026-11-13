import {
  useState } from 'react';
import { ScrollView,
  } from 'react-native';
import { Text,
  TextInput,
} from '@/components/Themed';
import { Card, PrimaryButton } from '@/components/ui';
import { useRental } from '@/context/RentalContext';
const labels = {pending:'Chờ xác nhận',confirmed:'Đã xác nhận',completed:'Đã xem phòng',cancelled:'Đã hủy'};
export default function Viewings() {
 const s=useRental(); const [roomId,setRoomId]=useState(''); const [date,setDate]=useState(''); const [message,setMessage]=useState(''); const [busy,setBusy]=useState(false);
 if (!s.currentUser) return <Text>Vui lòng đăng nhập để đặt lịch xem phòng.</Text>;
 const host=s.currentUser.role==='host';
 const items=(s.viewings??[]).filter(v=>host||v.userId===s.currentUser?.id).sort((a,b)=>a.scheduledAt.localeCompare(b.scheduledAt));
 return <ScrollView contentContainerStyle={{padding:20,gap:14}}>
 {host&&!!message&&<Text accessibilityRole="alert">{message}</Text>}
 <Text style={{fontSize:24,fontWeight:'bold'}}>Lịch xem phòng</Text>
 {!host && s.currentUser.role!=='admin' && <Card>
 <Text>Chọn phòng muốn xem</Text>
 {s.rooms.filter(r=>r.listed&&r.status==='vacant').map(r=><PrimaryButton key={r.id} title={(roomId===r.id?'✓ ':'')+r.code} tone="ghost" onPress={()=>setRoomId(r.id)}/>)}
 <Text>Ngày giờ tại Việt Nam: YYYY-MM-DD HH:mm</Text>
 <TextInput accessibilityLabel="Ngày giờ xem phòng" value={date} onChangeText={setDate} placeholder="2026-12-01 14:30" style={{padding:14,backgroundColor:'#fff',color:'#111'}}/>
 <PrimaryButton title={busy?'Đang gửi…':'Đặt lịch xem'} disabled={!roomId||busy} onPress={()=>void (async()=>{
 try {
 if(!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(date)) throw new Error('Nhập đúng định dạng ngày giờ.');
 const iso=date.replace(' ','T')+':00+07:00';
 const parsed=new Date(iso);
 if(!Number.isFinite(parsed.getTime())||new Date(parsed.getTime()+7*3600000).toISOString().slice(0,16)!==date.replace(' ','T')) throw new Error('Ngày giờ không hợp lệ.');
 setBusy(true); await s.bookViewing(roomId,iso); setMessage('Đã gửi lịch xem. Chờ chủ trọ xác nhận.');setDate('');
 } catch(e){setMessage(e instanceof Error?e.message:'Không thể đặt lịch.');}
 finally {setBusy(false);}
 })()}/>
 {!!message&&<Text accessibilityRole="alert">{message}</Text>}
 </Card>}
 {!items.length&&<Text>Chưa có lịch xem phòng.</Text>}
 {items.map(v=><Card key={v.id}><Text>{v.listing?.title ?? ('Phòng ' + (v.room?.code ?? s.roomById(v.roomId)?.code ?? 'đã ngừng đăng'))}</Text><Text>{v.name} · {v.phone}</Text>
 <Text>{new Date(v.scheduledAt).toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'})}</Text><Text>{labels[v.status]}</Text>
 {host&&v.status==='pending'&&<PrimaryButton title={busy?'Đang lưu…':'Xác nhận lịch'} disabled={busy} onPress={()=>void update(v.id,'confirmed')}/>}
 {host&&v.status==='confirmed'&&<PrimaryButton title={busy?'Đang lưu…':'Đánh dấu đã xem'} disabled={busy} onPress={()=>{if(Date.parse(v.scheduledAt)>Date.now()){setMessage('Chưa đến giờ xem phòng.');return;}void update(v.id,'completed');}}/>}
 {['pending','confirmed'].includes(v.status)&&<PrimaryButton title={busy?'Đang lưu…':'Hủy lịch'} disabled={busy} tone="ghost" onPress={()=>void update(v.id,'cancelled')}/>}
 </Card>)}
 </ScrollView>;

 async function update(id:string,status:'confirmed'|'completed'|'cancelled') {
  if(busy)return;
  setBusy(true);setMessage('');
  try{await s.updateViewing(id,status);setMessage('Đã cập nhật lịch xem.');}
  catch(e){setMessage(e instanceof Error?e.message:'Chưa cập nhật được lịch xem.');}
  finally{setBusy(false);}
 }
}
