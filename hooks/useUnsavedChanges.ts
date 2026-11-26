import { usePreventRemove } from 'expo-router';
import { useRef, useState } from 'react';
import { Alert, Platform } from 'react-native';

export function useUnsavedChanges(dirty: boolean, saving = false) {
  const saved = useRef(false);
  const prompting = useRef(false);
  const [leaving, setLeaving] = useState(false);

  function confirmDiscard(proceed: () => void) {
    if (saved.current || (!dirty && !saving)) { proceed(); return; }
    if (saving || prompting.current) return;
    const message = 'Bạn có thay đổi chưa lưu. Thoát mà không lưu?';
    if (Platform.OS === 'web') {
      if (window.confirm(message)) proceed();
      return;
    }
    prompting.current = true;
    Alert.alert('Thay đổi chưa lưu', message, [
      { text: 'Tiếp tục chỉnh sửa', style: 'cancel', onPress: () => { prompting.current = false; } },
      { text: 'Thoát', style: 'destructive', onPress: () => { prompting.current = false; proceed(); } },
    ], { cancelable: true, onDismiss: () => { prompting.current = false; } });
  }

  usePreventRemove(!leaving && (dirty || saving), ({ repeat }) => confirmDiscard(() => {
    setLeaving(true);
    repeat();
  }));

  return {
    confirmDiscard,
    markSaved: () => { saved.current = true; setLeaving(true); },
    markEdited: () => { saved.current = false; setLeaving(false); },
  };
}
