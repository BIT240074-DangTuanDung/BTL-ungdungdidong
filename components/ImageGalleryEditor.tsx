import {
  useRef,
  useState } from 'react';
import { Image,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import { Text, useThemeColor } from '@/components/Themed';
import { useRental } from '@/context/RentalContext';
import { pickRoomImages, prepareRoomImage, keepDemoImage } from '@/lib/images';
import { backendUrl, roomImageSource } from '@/lib/backend';

export function ImageGalleryEditor({images,onChange,roomId}:{images:string[];onChange:(next:string[])=>void|Promise<void>;roomId?:string}) {
  const store=useRental();
  // Remote host data is owner-scoped by the server; uploaded images are checked again by room ID.
  const canEdit=store.currentUser?.role==='host' && store.userRole==='host' && (!roomId||!!store.roomById(roomId));
  const [busy,setBusy]=useState(false);
  const lock=useRef(false);
  const [choose,setChoose]=useState(false);
  const [remove,setRemove]=useState<string>();
  const [message,setMessage]=useState('');
  const [error,setError]=useState('');
  const card=useThemeColor({},'card'), border=useThemeColor({},'border'), tint=useThemeColor({},'tint');
  const add=async(source:'library'|'files')=>{
    if(!canEdit||lock.current) return;
    lock.current=true;setBusy(true);setMessage('');setError('');
    let count=0;
    try {
      // Keep this call directly in the press handler so browsers allow the system picker.
      const selected=await pickRoomImages(source,Math.min(10,20-images.length));
      setChoose(false);
      let next=[...images];
      for(const uri of selected){
        setMessage(`Đang lưu ảnh ${count+1}/${selected.length}…`);
        const image=await prepareRoomImage(uri);
        if(backendUrl){
          if(!roomId)throw new Error('Lưu phòng trước khi thêm ảnh.');
          await store.uploadRoomImage(roomId,image.base64!);
        } else {
          next=[...next,await keepDemoImage(image.uri,image.base64!)];
          await onChange(next);
        }
        count++;
      }
      setMessage(count?`Đã lưu ${count} ảnh.`:'');
    }catch(e){setMessage(count?`Đã lưu ${count} ảnh trước khi gặp lỗi.`:'');setError(e instanceof Error?e.message:'Không thể thêm ảnh. Kiểm tra quyền truy cập ảnh và kết nối rồi thử lại.');}
    finally{lock.current=false;setBusy(false);}
  };
  const removeImage=async()=>{
    if(!canEdit||lock.current||!remove)return;
    lock.current=true;setBusy(true);setError('');setMessage('');
    try{await onChange(images.filter(uri=>uri!==remove));setRemove(undefined);setMessage('Đã gỡ ảnh khỏi phòng.');}
    catch(e){setError(e instanceof Error?e.message:'Chưa gỡ được ảnh.');}
    finally{lock.current=false;setBusy(false);}
  };
  if(!canEdit)return null;
  if(backendUrl&&!roomId)return <Text>Lưu phòng trước, sau đó mở chi tiết phòng và nhấn “+ Thêm ảnh”.</Text>;
  return <View style={{gap:12}}>
    <ScrollView horizontal contentContainerStyle={{gap:12,paddingVertical:8}}>
      {images.map((uri,index)=><View key={uri} style={{width:140}}>
        <Image source={roomImageSource(uri)} style={styles.thumb} resizeMode="cover"/>
        <Pressable accessibilityRole="button" accessibilityLabel={`Gỡ ảnh ${index+1}`} disabled={busy} onPress={()=>setRemove(uri)} style={styles.button}><Text>Gỡ ảnh {index+1}</Text></Pressable>
      </View>)}
      {images.length<20&&<Pressable accessibilityRole="button" accessibilityLabel="Thêm ảnh phòng" disabled={busy} onPress={()=>{setChoose(v=>!v);setError('');}} style={[styles.add,{backgroundColor:card,borderColor:border}]}><Text style={{fontSize:36,color:tint}}>+</Text><Text>{busy?'Đang lưu…':'Thêm ảnh'}</Text></Pressable>}
    </ScrollView>
    <Text>{images.length}/20 ảnh · Chọn tối đa 10 ảnh mỗi lần</Text>
    {choose&&!busy&&<View style={{flexDirection:'row',flexWrap:'wrap',gap:12}}>
      <Pressable accessibilityRole="button" onPress={()=>void add('library')} style={[styles.button,{backgroundColor:card,borderColor:border,borderWidth:1}]}><Text>Thư viện ảnh</Text></Pressable>
      <Pressable accessibilityRole="button" onPress={()=>void add('files')} style={[styles.button,{backgroundColor:card,borderColor:border,borderWidth:1}]}><Text>Tệp ảnh / thư mục khác</Text></Pressable>
    </View>}
    {remove&&<View style={{gap:8}}><Text>Gỡ ảnh này khỏi phòng?</Text><Pressable accessibilityRole="button" disabled={busy} onPress={()=>void removeImage()} style={styles.button}><Text>Xác nhận gỡ</Text></Pressable><Pressable accessibilityRole="button" disabled={busy} onPress={()=>setRemove(undefined)} style={styles.button}><Text>Hủy</Text></Pressable></View>}
    {!!message&&<Text accessibilityLiveRegion="polite">{message}</Text>}
    {!!error&&<Text accessibilityRole="alert">{error}</Text>}
  </View>;
}
const styles=StyleSheet.create({thumb:{width:140,height:110,borderRadius:12},add:{width:140,minHeight:110,borderWidth:1,borderStyle:'dashed',borderRadius:12,alignItems:'center',justifyContent:'center'},button:{minHeight:44,padding:12,borderRadius:10,justifyContent:'center'}});
