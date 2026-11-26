import { Alert, Platform } from 'react-native';

let notice: { title: string; message?: string; roomId?: string } | null = null;
const listeners = new Set<() => void>();

export function subscribeActionFeedback(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export const getActionFeedback = () => notice;

export function clearActionFeedback() {
  notice = null;
  for (const listener of listeners) listener();
}

export function showActionFeedback(title: string, message?: string, roomId?: string) {
  notice = { title, message, roomId };
  for (const listener of listeners) listener();
}

export const actionAlert: typeof Alert.alert = (title, message, buttons, options) => {
  if (!buttons?.length) {
    showActionFeedback(title ?? 'Thông báo', message ?? undefined);
    return;
  }
  if (Platform.OS === 'web' && typeof window !== 'undefined' && buttons.length === 2) {
    const cancel = buttons.find(button => button.style === 'cancel');
    const confirm = buttons.find(button => button !== cancel);
    if (cancel && confirm) {
      if (window.confirm([title, message].filter(Boolean).join('\n\n'))) confirm.onPress?.();
      else cancel?.onPress?.();
      return;
    }
  }
  Alert.alert(title, message, buttons, options);
};
