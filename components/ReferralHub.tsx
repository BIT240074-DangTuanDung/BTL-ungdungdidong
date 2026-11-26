import { useCallback, useState } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { Card, PrimaryButton } from '@/components/ui';
import { Text, TextInput, useThemeColor } from '@/components/Themed';
import { BackendError, request } from '@/lib/backend';
import { referralPage, referralPageSize } from '@/lib/referrals';

export function referralFeedback(cause: unknown, fallback: string) {
  if (cause instanceof BackendError) {
    if (cause.status === 400) return 'Vui lòng kiểm tra lại thông tin đã nhập.';
    if ([403, 404, 409].includes(cause.status)) return cause.message;
    if (cause.status === 429) return 'Có quá nhiều yêu cầu. Vui lòng thử lại sau.';
  }
  return fallback;
}

export function useReferralPage<T>(path: string, enabled: boolean, revision: number) {
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<{ key: string; items: T[]; error: string }>();
  const [retry, setRetry] = useState(0);
  const key = JSON.stringify([path, page, retry, revision]);
  const current = result?.key === key ? result : undefined;
  const items = current?.items ?? [];
  useFocusEffect(useCallback(() => {
    if (!enabled) return;
    let active = true;
    setResult(undefined);
    void request<T[]>(referralPage(path, page)).then(rows => {
      if (active) setResult({ key, items: rows, error: '' });
    }).catch(cause => {
      if (active) setResult({ key, items: [], error: referralFeedback(cause, 'Chưa tải được dữ liệu. Vui lòng thử lại.') });
    });
    return () => { active = false; };
  }, [path, enabled, page, key]));
  return { page, setPage, items, hasMore: items.length === referralPageSize, loading: !current, error: current?.error ?? '',
    retry: () => setRetry(value => value + 1) };
}

export function useReferralTime(expirations: string[]) {
  const [now, setNow] = useState(Date.now);
  const next = expirations.reduce((earliest, value) => {
    const end = Date.parse(value);
    return end > now ? Math.min(earliest, end) : earliest;
  }, Infinity);
  useFocusEffect(useCallback(() => {
    if (!Number.isFinite(next)) return;
    const remaining = next - Math.max(now, Date.now());
    const timer = setTimeout(() => setNow(Date.now()), Math.min(Math.max(0, remaining), 2_147_483_647));
    return () => clearTimeout(timer);
  }, [next, now]));
  return now;
}

export function ReferralPageControls({ state, empty }: {
  state: { page: number; setPage: (page: number) => void; hasMore: boolean; loading: boolean;
    error: string; retry: () => void; items: unknown[] };
  empty: string;
}) {
  if (state.loading) return <ActivityIndicator accessibilityLabel="Đang tải" />;
  if (state.error) return <Card><Text accessibilityRole="alert">{state.error}</Text>
    <PrimaryButton title="Thử lại" tone="ghost" onPress={state.retry} />
  </Card>;
  return <>
    {!state.items.length && <Text>{empty}</Text>}
    <View style={styles.actions}>
      {state.page > 1 && <PrimaryButton title="Trang trước" tone="ghost" onPress={() => state.setPage(state.page - 1)} />}
      {state.hasMore && <PrimaryButton title="Trang sau" tone="ghost" onPress={() => state.setPage(state.page + 1)} />}
    </View>
  </>;
}

export function ReferralInput({ label, value, onChangeText, placeholder, multiline, disabled }: {
  label: string; value: string; onChangeText: (value: string) => void; placeholder?: string;
  multiline?: boolean; disabled?: boolean;
}) {
  const border = useThemeColor({}, 'border');
  return <>
    <Text>{label}</Text>
    <TextInput accessibilityLabel={label} value={value} onChangeText={onChangeText}
      editable={!disabled} placeholder={placeholder} multiline={multiline}
      style={[styles.input, { borderColor: border }]} />
  </>;
}

const styles = StyleSheet.create({
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  input: { padding: 10, borderRadius: 10, borderWidth: 1, minHeight: 44 },
});
