import { actionAlert } from '@/lib/action-feedback';
import { router } from 'expo-router';
import {
  useEffect,
  useRef,
  useState } from 'react';
import { Image, ScrollView,
  View,
  } from 'react-native';
import { Text,
  TextInput,
} from '@/components/Themed';
import { Card, PrimaryButton } from '@/components/ui';
import { hub } from '@/components/RoomHub';
import { useRental } from '@/context/RentalContext';
import { useUnsavedChanges } from '@/hooks/useUnsavedChanges';
import { request, roomImageSource } from '@/lib/backend';
import { formatVnd } from '@/lib/format';
import { listingLabels, type Listing } from '@/lib/marketplace';
type Profile = {
  userId: string;
  displayName: string;
  bio: string;
  publicPhone: string | null;
  status: string;
  statusReason: string;
};

function loadPage(page: number) {
  return Promise.all([
    request<Listing[]>(`/v1/landlord/listings?page=${page}&limit=20`),
    request<Profile | null>('/v1/me/landlord-profile'),
  ]);
}

export default function LandlordListings() {
  const store = useRental();
  const [items, setItems] = useState<Listing[]>([]),
    [profile, setProfile] = useState<Profile | null>(null),
    [page, setPage] = useState(1),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');
  const [images, setImages] = useState<string[]>([]);
  const [editing, setEditing] = useState<Listing | null>(null),
    [roomId, setRoomId] = useState(''),
    [title, setTitle] = useState(''),
    [description, setDescription] = useState(''),
    [price, setPrice] = useState(''),
    [showForm, setShowForm] = useState(false),
    [history, setHistory] = useState<
      { id: string; status: string; reason: string; createdAt: string }[]
    >([]);
  const lock = useRef(true);
  const { confirmDiscard } = useUnsavedChanges(showForm && (roomId !== (editing?.roomId ?? '') || title !== (editing?.title ?? '') ||
    description !== (editing?.description ?? '') || price !== (editing?.price ?? '') ||
    images.join('\n') !== (editing?.images ?? []).join('\n')), busy);
  useEffect(() => {
    let active = true;
    void loadPage(page)
      .then(([rows, value]) => {
        if (active) {
          setItems(rows);
          setProfile(value);
        }
      })
      .catch((e) => {
        if (active) setError(e instanceof Error ? e.message : 'Không tải được danh sách tin.');
      })
      .finally(() => {
        if (active) {
          lock.current = false;
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [page]);

  function loadAnotherPage(nextPage: number) {
    setLoading(true);
    setError('');
    setItems([]);
    setPage(nextPage);
  }

  function changePage(nextPage: number) {
    if (lock.current || nextPage === page) return;
    lock.current = true;
    loadAnotherPage(nextPage);
  }
  async function run(action?: () => Promise<unknown>, returnToFirstPage = false) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    let changingPage = false;
    try {
      await action?.();
      if (returnToFirstPage && page !== 1) {
        changingPage = true;
        loadAnotherPage(1);
        return;
      }
      try {
        const [rows, value] = await loadPage(page);
        setItems(rows);
        setProfile(value);
      } catch (error) {
        if (!action) throw error;
        setError('Đã lưu thay đổi. Chưa tải lại được danh sách tin. Vui lòng bấm Tải lại.');
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Không thể lưu.');
    } finally {
      if (!changingPage) lock.current = false;
      setBusy(false);
    }
  }
  function edit(item?: Listing) {
    confirmDiscard(() => {
      setEditing(item ?? null);
      setRoomId(item?.roomId ?? '');
      setTitle(item?.title ?? '');
      setDescription(item?.description ?? '');
      setPrice(item?.price ?? '');
      setImages(item?.images ?? []);
      setNotice('');
      setShowForm(true);
      setHistory([]);
    });
  }
  const selectedRoom = store.rooms.find(room => room.id === roomId);
  function saveListing(submit: boolean) {
    setNotice('');
    void run(async () => {
      const rent = selectedRoom ? String(selectedRoom.price) : price;
      if (!selectedRoom && (!editing || !roomId)) throw new Error('Chọn phòng thuộc khu trọ của bạn.');
      if (submit && selectedRoom?.status !== 'vacant') throw new Error('Chỉ phòng trống mới có thể gửi duyệt.');
      if (title.trim().length < 3 || description.trim().length < 10 || !/^\d+(\.\d{1,2})?$/.test(rent)) {
        throw new Error('Nhập tiêu đề từ 3 ký tự, mô tả từ 10 ký tự và kiểm tra giá thuê của phòng.');
      }
      const saved = await request<Listing>('/v1/landlord/listings' + (editing ? '/' + editing.id : ''), editing ? 'PATCH' : 'POST', {
        title: title.trim(), description: description.trim(), price: rent, images, submit,
        ...(editing ? { version: editing.version } : { roomId }),
      });
      setItems(rows => [saved, ...rows.filter(row => row.id !== saved.id)].slice(0, 20));
      setNotice(submit ? 'Đã gửi phòng để Admin kiểm duyệt.' : 'Đã lưu bản nháp.');
      setShowForm(false);
    }, !editing);
  }
  if (store.currentUser?.role !== 'host')
    return <Text style={{ padding: 20 }}>Chỉ chủ trọ được truy cập.</Text>;
  return (
    <ScrollView
      contentContainerStyle={hub.page}
      keyboardShouldPersistTaps="handled"
    >
      <Text style={hub.title}>Phòng đang cho thuê</Text>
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
            : loading ? 'Đang tải hồ sơ…' : error ? 'Chưa tải được hồ sơ' : 'Chưa có hồ sơ'}
        </Text>
        {profile?.statusReason ? <Text>{profile.statusReason}</Text> : null}
      </Card>
      {!!notice && <Text accessibilityLiveRegion="polite">{notice}</Text>}
      {!!error && <Text accessibilityRole="alert">{error}</Text>}
      <View style={{ gap: 10 }}>
        <PrimaryButton
          title="Tạo tin mới"
          disabled={busy || loading || profile?.status !== 'APPROVED'}
          onPress={() => edit()}
        />
        <PrimaryButton
          title="Tải lại"
          tone="ghost"
          disabled={busy || loading}
          onPress={() => void run()}
        />
      </View>
      {showForm && (
        <Card>
          <Text style={hub.section}>
            {editing ? 'Chỉnh sửa tin' : 'Tin mới'}
          </Text>
          {!editing && store.rooms.map((room) => (
                <PrimaryButton
                  key={room.id}
                  title={`${roomId === room.id ? '✓ ' : ''}${room.code} · ${store.properties.find((p) => p.id === room.propertyId)?.name ?? 'Khu trọ'}${room.status === 'vacant' ? '' : ' · ' + ({ occupied: 'Đang có người ở', reserved: 'Đã giữ chỗ', maintenance: 'Đang bảo trì' } as Record<string, string>)[room.status]}`}
                  tone="ghost"
                  disabled={busy || room.status !== 'vacant'}
                  onPress={() => {
                    setRoomId(room.id);
                    setTitle('Phòng ' + room.code);
                    setDescription(room.description);
                    setPrice(String(room.price));
                    setImages(room.images ?? []);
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
          {!!selectedRoom && <>
            <Text>Giá thuê {formatVnd(selectedRoom.price)} / tháng · {selectedRoom.area} m²</Text>
            <Text>Chọn ảnh hiển thị trong tin</Text>
            {(selectedRoom.images ?? []).map((uri, index) => <View key={uri}>
              <Image source={roomImageSource(uri)} style={{ width: 105, height: 75, borderRadius: 6 }} />
              <PrimaryButton title={images.includes(uri) ? `Bỏ ảnh ${index + 1}` : `Chọn ảnh ${index + 1}`} tone="ghost" disabled={busy}
                onPress={() => setImages(rows => rows.includes(uri) ? rows.filter(value => value !== uri) : [...rows, uri])} />
            </View>)}
            <PrimaryButton title="Thêm ảnh trong hồ sơ phòng" tone="ghost" disabled={busy}
              onPress={() => confirmDiscard(() => router.push({ pathname: '/room/[id]', params: { id: selectedRoom.id } }))} />
          </>}
          <Text style={hub.subtitle}>
            Địa chỉ, diện tích, giá và tiện ích được lấy từ phòng. Tin đã gửi chỉ hiển thị sau khi Admin phê duyệt.
          </Text>
          {selectedRoom && selectedRoom.status !== 'vacant' && <Text>Phòng hiện chưa trống nên chưa thể gửi duyệt.</Text>}
          <PrimaryButton
            title={busy ? 'Đang lưu…' : 'Lưu và gửi duyệt'}
            disabled={busy || selectedRoom?.status !== 'vacant'}
            onPress={() => saveListing(true)}
          />
          <PrimaryButton
            title="Lưu bản nháp"
            tone="ghost"
            disabled={busy}
            onPress={() => saveListing(false)}
          />
          <PrimaryButton
            title="Đóng biểu mẫu"
            tone="ghost"
            onPress={() => confirmDiscard(() => setShowForm(false))}
          />
        </Card>
      )}
      {loading && <Text accessibilityLiveRegion="polite">Đang tải tin đăng…</Text>}
      {!loading && !busy && !error && items.length === 0 && <Text>Chưa có tin đăng ở trang này. Bạn có thể tạo tin từ phòng của mình.</Text>}
      {!loading && items.map((item) => (
        <Card key={item.id}>
          <Text style={hub.section}>{item.title}</Text>
          <Text>{listingLabels[item.status ?? ''] ?? 'Chưa rõ trạng thái'}</Text>
          <Text>{item.address}</Text>
          {!!item.decisionNote && <Text>{item.decisionNote}</Text>}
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
                void run(async () => {
                  const submitted = await request<Listing>(`/v1/landlord/listings/${item.id}/submit`, 'POST', {
                    version: item.version,
                  });
                  setItems((rows) => rows.map((row) => row.id === submitted.id ? submitted : row));
                  setNotice('Đã gửi phòng để Admin kiểm duyệt.');
                })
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
                .catch((e) => actionAlert('Không tải được', e.message));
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
          disabled={page === 1 || busy || loading}
          onPress={() => changePage(page - 1)}
        />
        <Text>{page}</Text>
        <PrimaryButton
          title="Trang sau"
          tone="ghost"
          disabled={items.length < 20 || busy || loading}
          onPress={() => changePage(page + 1)}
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
