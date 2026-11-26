import RevenueTotals from '@/components/RevenueTotals';
import { backendUrl } from '@/lib/backend';
import { paymentMonth } from '@/lib/business';
import { useState } from 'react';
import { ScrollView,
  Pressable,
} from 'react-native';
import { Text, View } from '@/components/Themed';
import { Card } from '@/components/ui';
import { hub } from '@/components/RoomHub';
import { useRental } from '@/context/RentalContext';
import { formatVnd, calcInvoiceTotal } from '@/lib/format';
function LegacyRevenue(){const store=useRental();const periods=Array.from(new Set(store.invoices.filter(i=>i.status==='paid'&&i.paidAt).map(i=>paymentMonth(i.paidAt)!))).sort().reverse();const [selected,setSelected]=useState('');const period=selected||periods[0];if(store.userRole!=='host')return <Text style={{padding:24}}>Vui lòng đăng nhập tài khoản chủ trọ để xem doanh thu.</Text>;const total=(p:string)=>store.invoices.filter(i=>paymentMonth(i.paidAt)===p&&i.status==='paid').reduce((s,i)=>{const r=store.roomById(i.roomId);return s+calcInvoiceTotal(i,r?.electricityRate??0,r?.waterRate??0)},0);const months=periods.slice(0,6).reverse();const max=Math.max(1,...months.map(total));return <ScrollView contentContainerStyle={hub.page}><ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{gap:8}}>{periods.map(p=><Pressable key={p} onPress={()=>setSelected(p)} style={{padding:12,backgroundColor:p===period?'#0060DF':'#EAF3FF',borderRadius:10}}><Text style={{color:p===period?'white':'#0060DF'}}>{p}</Text></Pressable>)}</ScrollView><Card style={{backgroundColor:'#EAF3FF'}}><Text style={{color:'#26354B'}}>Tổng doanh thu đã thu</Text><Text style={{fontSize:30,fontWeight:'800',color:'#152238'}}>{formatVnd(period?total(period):0)}</Text><Text style={hub.subtitle}>Theo tháng nhận tiền {period??'—'}</Text></Card><View style={[hub.row,{alignItems:'flex-end',height:180}]}>{months.map(p=><View key={p} style={{flex:1,alignItems:'center',gap:8}}><View style={{width:'70%',height:Math.max(2,total(p)/max*140),backgroundColor:p===period?'#0060DF':'#74AAFF',borderTopLeftRadius:5,borderTopRightRadius:5}}/><Text style={{fontSize:10}}>{p}</Text></View>)}</View><Text style={hub.section}>Chi tiết thu</Text>{store.invoices.filter(i=>paymentMonth(i.paidAt)===period&&i.status==='paid').map(i=>{const r=store.roomById(i.roomId);return <Card key={i.id}><View style={hub.row}><Text>Phòng {r?.code}</Text><Text style={{fontWeight:'700'}}>{formatVnd(calcInvoiceTotal(i,r?.electricityRate??0,r?.waterRate??0))}</Text></View></Card>})}{!periods.length&&<Text style={hub.subtitle}>Chưa có dữ liệu hóa đơn.</Text>}</ScrollView>;}

export default function RevenueScreen() {
  const { userRole, currentUser } = useRental();
  if (userRole !== 'host') return <Text style={hub.page}>Chỉ chủ trọ được xem doanh thu.</Text>;
  return backendUrl ? <RevenueTotals accountId={currentUser?.id} /> : <LegacyRevenue />;
}
