import { actionAlert } from '@/lib/action-feedback';
import { useRef, useState } from 'react';

export function useSaveAction(onError?: (message: string) => void) {
  const lock=useRef(false);
  const [saving,setSaving]=useState(false);
  const save=async(action:()=>Promise<void>)=>{
    if(lock.current)return;
    lock.current=true;setSaving(true);
    try {await action();}
    catch(e){
      const message = e instanceof Error ? e.message : 'Kiểm tra kết nối và thử lại.';
      if (onError) onError(message);
      else actionAlert('Chưa lưu được', message);
    }
    finally{lock.current=false;setSaving(false);}
  };
  return {saving,save};
}
