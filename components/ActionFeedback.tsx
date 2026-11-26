import { useEffect, useSyncExternalStore } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from '@/components/Themed';
import { clearActionFeedback, getActionFeedback, subscribeActionFeedback } from '@/lib/action-feedback';

export function ActionFeedback({ roomId }: { roomId?: string } = {}) {
  const notice = useSyncExternalStore(subscribeActionFeedback, getActionFeedback, () => null);
  const current = notice?.roomId === roomId ? notice : null;
  useEffect(() => {
    if (!current) return;
    const timer = setTimeout(clearActionFeedback, 6500);
    return () => clearTimeout(timer);
  }, [current]);

  if (!current) return null;
  return <View pointerEvents="none" style={roomId ? styles.inline : styles.banner}>
    <Text accessibilityRole="alert" style={styles.title}>{current.title}</Text>
    {!!current.message && <Text style={styles.message}>{current.message}</Text>}
  </View>;
}

const styles = StyleSheet.create({
  inline: { marginHorizontal: 16, marginVertical: 8, borderRadius: 14, padding: 14, backgroundColor: '#102B50' },
  banner: { position: 'absolute', left: 16, right: 16, bottom: 84, alignSelf: 'center', maxWidth: 540,
    zIndex: 50, borderRadius: 14, padding: 14, backgroundColor: '#102B50' },
  title: { color: '#FFFFFF', fontSize: 16, fontWeight: '700' },
  message: { color: '#EBF3FF', fontSize: 14, marginTop: 4 },
});
