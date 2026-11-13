import {
  useCallback,
  useEffect,
  useRef,
  useState } from 'react';
import { Alert,
  ScrollView,
  View,
  } from 'react-native';
import { Text,
  TextInput,
} from '@/components/Themed';
import { Card, PrimaryButton } from '@/components/ui';
import { hub } from '@/components/RoomHub';
import { useRental } from '@/context/RentalContext';
import { request } from '@/lib/backend';
import { listingLabels, type Listing } from '@/lib/marketplace';
type Profile = {
  userId: string;
  displayName: string;
  bio: string;
  publicPhone: string | null;
  status: string;
  statusReason: string;
};
export default function LandlordListings() {
  const store = useRental();
  const [items, setItems] = useState<Listing[]>([]),
    [profile, setProfile] = useState<Profile | null>(null),
    [page, setPage] = useState(1),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<Listing | null>(null),
    [roomId, setRoomId] = useState(''),
    [title, setTitle] = useState(''),
    [description, setDescription] = useState(''),
    [price, setPrice] = useState(''),
    [showForm, setShowForm] = useState(false),
    [history, setHistory] = useState<
      { id: string; status: string; reason: string; createdAt: string }[]
    >([]);
  const lock = useRef(false);
  const reload = useCallback(async () => {
    const [rows, value] = await Promise.all([
      request<Listing[]>(`/v1/landlord/listings?page=${page}&limit=20`),
      request<Profile | null>('/v1/me/landlord-profile'),
    ]);
    setItems(rows);
    setProfile(value);
  }, [page]);
  useEffect(() => {
    let active = true;
    void Promise.all([
      request<Listing[]>(`/v1/landlord/listings?page=${page}&limit=20`),
      request<Profile | null>('/v1/me/landlord-profile'),
    ])
      .then(([rows, value]) => {
        if (active) {
          setItems(rows);
          setProfile(value);
        }
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [page]);
  async function run(fn: () => Promise<unknown>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      await fn();
      await reload();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Không thể lưu.');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function edit(item?: Listing) {
    setEditing(item ?? null);
    setRoomId(item?.roomId ?? '');
    setTitle(item?.title ?? '');
    setDescription(item?.description ?? '');
    setPrice(item?.price ?? '');
    setShowForm(true);
    setHistory([]);
  }
  if (store.currentUser?.role !== 'host')
    return <Text style={{ padding: 20 }}>Chỉ chủ trọ được truy cập.</Text>;
  return (
    <ScrollView
      contentContainerStyle={hub.page}
      keyboardShouldPersistTaps="handled"
    >
      <Text style={hub.title}>Tin đăng của tôi</Text>
      <Text style={hub.subtitle}>
        Tạo tin từ phòng của bạn. Tin chỉ công khai sau khi được quản trị viên
        duyệt.
      </Text>
      <Card>
        <Text>
          Hồ sơ:{' '}
          {profile
            ? (
                {
                  PENDING: 'Chờ duyệt',
                  APPROVED: 'Đã duyệt',
                  REJECTED: 'Bị từ chối',
                  SUSPENDED: 'Đình chỉ',
                } as Record<string, string>
              )[profile.status]
            : 'Chưa có hồ sơ'}
        </Text>
        {profile?.statusReason && <Text>{profile.statusReason}</Text>}
        {profile && (
          <>
            <TextInput
              accessibilityLabel="Tên công khai"
              value={profile.displayName}
              onChangeText={(displayName) =>
                setProfile({ ...profile, displayName })
              }
              style={input}
            />
            <TextInput
              accessibilityLabel="Giới thiệu chủ trọ"
              value={profile.bio}
              onChangeText={(bio) => setProfile({ ...profile, bio })}
              placeholder="Giới thiệu"
              style={input}
            />
            <TextInput
              accessibilityLabel="Số điện thoại công khai"
              value={profile.publicPhone ?? ''}
              onChangeText={(publicPhone) =>
                setProfile({ ...profile, publicPhone })
              }
              placeholder="Số điện thoại công khai (tùy chọn)"
              keyboardType="phone-pad"
              style={input}
            />
            <PrimaryButton
              title="Lưu thông tin công khai"
              tone="ghost"
              disabled={busy || profile.status === 'SUSPENDED'}
              onPress={() =>
                void run(() =>
                  request('/v1/me/landlord-profile', 'PATCH', {
                    displayName: profile.displayName,
                    bio: profile.bio,
                    publicPhone: profile.publicPhone || null,
                  }),
                )
              }
            />
          </>
        )}
      </Card>
      {error && <Text accessibilityRole="alert">{error}</Text>}
      <View style={{ gap: 10 }}>
        <PrimaryButton
          title="Tạo tin mới"
          disabled={busy || profile?.status !== 'APPROVED'}
          onPress={() => edit()}
        />
        <PrimaryButton
          title="Tải lại"
          tone="ghost"
          disabled={busy}
          onPress={() => void run(async () => {})}
        />
      </View>
      {showForm && (
        <Card>
          <Text style={hub.section}>
            {editing ? 'Chỉnh sửa tin' : 'Tin mới'}
          </Text>
          {!editing &&
            store.rooms
              .filter((room) => room.status === 'vacant')
              .map((room) => (
                <PrimaryButton
                  key={room.id}
                  title={`${roomId === room.id ? '✓ ' : ''}${room.code} · ${store.properties.find((p) => p.id === room.propertyId)?.name ?? ''}`}
                  tone="ghost"
                  onPress={() => {
                    setRoomId(room.id);
                    setTitle('Phòng ' + room.code);
                    setDescription(room.description);
                    setPrice(String(room.price));
                  }}
                />
              ))}
          <TextInput
            accessibilityLabel="Tiêu đề tin"
            placeholder="Tiêu đề"
            value={title}
            onChangeText={setTitle}
            maxLength={200}
            style={input}
          />
          <TextInput
            accessibilityLabel="Nội dung tin"
            placeholder="Mô tả phòng, tối thiểu 10 ký tự"
            value={description}
            onChangeText={setDescription}
            maxLength={5000}
            multiline
            style={[input, { minHeight: 110 }]}
          />
          <TextInput
            accessibilityLabel="Giá chào thuê"
            placeholder="Giá thuê mỗi tháng"
            value={price}
            onChangeText={setPrice}
            keyboardType="numeric"
            style={input}
          />
          <Text style={hub.subtitle}>
            Địa chỉ, diện tích, ảnh và tiện ích được lấy từ phòng. Sửa tin đang
            đăng sẽ đưa tin về bản nháp.
          </Text>
          <PrimaryButton
            title="Lưu bản nháp"
            disabled={busy}
            onPress={() =>
              void run(async () => {
                if (
                  !roomId ||
                  title.trim().length < 3 ||
                  description.trim().length < 10 ||
                  !/^\d+(\.\d{1,2})?$/.test(price)
                )
                  throw new Error(
                    'Chọn phòng và nhập đủ tiêu đề, mô tả, giá hợp lệ.',
                  );
                await request(
                  '/v1/landlord/listings' + (editing ? '/' + editing.id : ''),
                  editing ? 'PATCH' : 'POST',
                  {
                    title: title.trim(),
                    description: description.trim(),
                    price,
                    ...(editing ? { version: editing.version } : { roomId }),
                  },
                );
                setShowForm(false);
              })
            }
          />
          <PrimaryButton
            title="Đóng biểu mẫu"
            tone="ghost"
            onPress={() => setShowForm(false)}
          />
        </Card>
      )}
      {items.map((item) => (
        <Card key={item.id}>
          <Text style={hub.section}>{item.title}</Text>
          <Text>{listingLabels[item.status ?? ''] ?? item.status}</Text>
          <Text>{item.address}</Text>
          {item.decisionNote && <Text>{item.decisionNote}</Text>}
          <PrimaryButton
            title="Chỉnh sửa"
            tone="ghost"
            disabled={busy || profile?.status !== 'APPROVED'}
            onPress={() => edit(item)}
          />
          {['DRAFT', 'REJECTED'].includes(item.status ?? '') && (
            <PrimaryButton
              title="Gửi duyệt"
              disabled={busy || profile?.status !== 'APPROVED'}
              onPress={() =>
                void run(() =>
                  request(`/v1/landlord/listings/${item.id}/submit`, 'POST', {
                    version: item.version,
                  }),
                )
              }
            />
          )}
          {['PUBLISHED', 'PENDING_REVIEW'].includes(item.status ?? '') && (
            <PrimaryButton
              title="Gỡ tin"
              tone="ghost"
              disabled={busy}
              onPress={() =>
                void run(() =>
                  request(`/v1/landlord/listings/${item.id}/withdraw`, 'POST', {
                    version: item.version,
                  }),
                )
              }
            />
          )}
          <PrimaryButton
            title="Lịch sử kiểm duyệt"
            tone="ghost"
            onPress={() => {
              void request<typeof history>(
                `/v1/landlord/listings/${item.id}/history`,
              )
                .then(setHistory)
                .catch((e) => Alert.alert('Không tải được', e.message));
            }}
          />
        </Card>
      ))}
      {history.map((item) => (
        <Card key={item.id}>
          <Text>
            {listingLabels[item.status]} ·{' '}
            {new Date(item.createdAt).toLocaleString('vi-VN')}
          </Text>
          <Text>{item.reason}</Text>
        </Card>
      ))}
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <PrimaryButton
          title="Trang trước"
          tone="ghost"
          disabled={page === 1 || busy}
          onPress={() => setPage((p) => p - 1)}
        />
        <Text>{page}</Text>
        <PrimaryButton
          title="Trang sau"
          tone="ghost"
          disabled={items.length < 20 || busy}
          onPress={() => setPage((p) => p + 1)}
        />
      </View>
    </ScrollView>
  );
}
const input = {
  backgroundColor: '#fff',
  color: '#17243B',
  borderWidth: 1,
  borderColor: '#D5E0ED',
  borderRadius: 10,
  padding: 12,
  marginVertical: 5,
};
