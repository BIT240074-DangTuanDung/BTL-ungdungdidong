import { useRef, useState } from 'react';
import { Alert } from 'react-native';

export function useSaveAction() {
  const lock=useRef(false);
  const [saving,setSaving]=useState(false);
  const save=async(action:()=>Promise<void>)=>{
    if(lock.current)return;
    lock.current=true;setSaving(true);
    try {await action();}
    catch(e){Alert.alert('Chưa lưu được',e instanceof Error?e.message:'Kiểm tra kết nối và thử lại.');}
    finally{lock.current=false;setSaving(false);}
  };
  return {saving,save};
}
