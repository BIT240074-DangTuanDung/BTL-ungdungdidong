import { useCallback, useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { router, useIsFocused } from 'expo-router';
import { Text } from './Themed';
import { MenuRow, hub } from './RoomHub';
import { PrimaryButton } from './ui';
import { requestPage } from '@/lib/backend';
import { marketplaceEnabled } from '@/lib/marketplace';
import { displayText } from '@/lib/presentation';

type Owner = { userId: string; displayName: string };

export default function LandlordDirectory({ fromSignIn = false, refreshVersion = 0, onRefreshFinished }: {
  fromSignIn?: boolean;
  refreshVersion?: number;
  onRefreshFinished?: () => void;
}) {
  const [owners, setOwners] = useState<Owner[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const focused = useIsFocused();
  const pending = useRef(false);
  const generation = useRef(0);
  const load = useCallback(async (cursor: string | null) => {
    const current = ++generation.current;
    pending.current = true;
    setLoading(true);
    setError(false);
    if (!cursor) {
      setOwners([]);
      setNextCursor(null);
    }
    try {
      const query = cursor ? '&cursor=' + encodeURIComponent(cursor) : '';
      const { data, pagination } = await requestPage<Owner>('/v1/public/landlords?limit=20' + query);
      if (generation.current !== current) return;
      setOwners(previous => {
        const unique = new Map((cursor ? previous : []).map(owner => [owner.userId, owner]));
        for (const owner of data) unique.set(owner.userId, owner);
        return [...unique.values()];
      });
      setNextCursor(pagination?.nextCursor ?? null);
    } catch {
      if (generation.current === current) setError(true);
    } finally {
      if (generation.current === current) {
        pending.current = false;
        setLoading(false);
        if (!cursor) onRefreshFinished?.();
      }
    }
  }, [onRefreshFinished]);
  useEffect(() => {
    if (!marketplaceEnabled || !focused) return;
    // Pull-to-refresh changes the revision without replacing the sign-in form.
    const timer = setTimeout(() => void load(null), 0);
    return () => {
      clearTimeout(timer);
      generation.current += 1;
    };
  }, [focused, load, refreshVersion]);
  if (!marketplaceEnabled) return null;
  return <View style={{ gap: 8, marginVertical: 14 }}>
    <Text accessibilityRole="header" style={hub.section}>Danh sách chủ trọ</Text>
    {owners.map(({userId: id, displayName: name}) => (
      <MenuRow key={id} title={displayText(name, 'Chủ trọ')} icon="⌂" onPress={() => {
        const destination = { pathname: '/landlord/[id]', params: { id } } as const;
        if (fromSignIn) router.replace(destination);
        else router.navigate(destination);
      }} />
    ))}
    {loading ? <Text accessibilityRole="progressbar">Đang tải danh sách chủ trọ…</Text> : error ? <>
      <Text accessibilityRole="alert">Chưa tải được danh sách chủ trọ. Vui lòng thử lại.</Text>
      <PrimaryButton title="Thử lại" tone="ghost" onPress={() => { if (!pending.current) void load(nextCursor); }} />
    </> : nextCursor ? (
      <PrimaryButton title="Xem thêm chủ trọ" tone="ghost" onPress={() => { if (!pending.current) void load(nextCursor); }} />
    ) : owners.length === 0 ? <Text>Chưa có chủ trọ đang hoạt động.</Text> : null}
  </View>;
}
