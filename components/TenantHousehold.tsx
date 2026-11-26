import { useCallback, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { Text } from './Themed';
import { Card, PrimaryButton } from './ui';
import { BackendError, request } from '@/lib/backend';

type Household = {
  occupied: number; capacity: number;
  members: { name: string; isYou: boolean }[];
};

export function TenantHousehold({ roomId }: { roomId: string }) {
  const [result, setResult] = useState<{ key: string; data?: Household; error?: string }>();
  const [revision, setRevision] = useState(0);
  const loadKey = roomId + ':' + revision;
  const { data, error } = result?.key === loadKey ? result : {};
  useFocusEffect(useCallback(() => {
    let active = true;
    const update = async () => {
      try {
        const row = await request<Household>('/v1/tenancies/rooms/' + encodeURIComponent(roomId) + '/members');
        if (active) setResult({ key: loadKey, data: row });
      } catch (failure) {
        if (!active) return;
        const unsupported = failure instanceof BackendError && failure.status === 404 && failure.code !== 'ROOM_MEMBERSHIP_REQUIRED';
        setResult({ key: loadKey, error: unsupported ? 'Máy chủ chưa hỗ trợ danh sách thành viên mới.' :
          failure instanceof Error ? failure.message : 'Chưa tải được thành viên. Hãy thử lại.' });
      }
    };
    void update();
    return () => { active = false; };
  }, [roomId, loadKey]));
  return <Card>
    <Text accessibilityRole="header" style={{ fontSize: 18, fontWeight: '800' }}>Thành viên trong phòng</Text>
    {!data && !error && <Text>Đang tải thành viên…</Text>}
    {data && <>
      <Text>Đang ở {data.occupied} người · Sức chứa tối đa {data.capacity}</Text>
      {data.members.map((member, index) => <Text key={member.name + ':' + index}>{member.name}{member.isYou ? ' · Bạn' : ''}</Text>)}
    </>}
    {!!error && <Text accessibilityRole="alert">{error}</Text>}
    <PrimaryButton title={error ? 'Thử lại' : 'Cập nhật thành viên'} tone="ghost"
      onPress={() => setRevision(value => value + 1)} />
  </Card>;
}

