import {
  useEffect,
  useState } from 'react';
import { TextInput,
  View,
} from 'react-native';
import { Text } from './Themed';
import { PrimaryButton } from './ui';
import { hub } from './RoomHub';
import { BackendError, request } from '@/lib/backend';

type Review = { rating: number; comment: string };
export function ContractReview({ contractId }: { contractId: string }) {
  const [open, setOpen] = useState(false);
  const [review, setReview] = useState<Review | null | undefined>();
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function show() {
    setBusy(true);
    setError('');
    try {
      setReview(await request<Review | null>('/me/reviews/' + contractId));
      setOpen(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Không tải được đánh giá.');
    } finally {
      setBusy(false);
    }
  }
  async function save() {
    setBusy(true);
    setError('');
    try {
      setReview(
        await request<Review>('/reviews', 'POST', {
          contractId,
          rating,
          comment: comment.trim(),
        }),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Không lưu được đánh giá.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <View style={{ gap: 8 }}>
      {!open && (
        <PrimaryButton
          title="Đánh giá của tôi"
          disabled={busy}
          tone="ghost"
          onPress={() => void show()}
        />
      )}
      {open &&
        (review ? (
          <>
            <Text>{'★'.repeat(review.rating)} · Đã gửi đánh giá</Text>
            <Text>{review.comment}</Text>
          </>
        ) : (
          <>
            <Text>Trải nghiệm thuê phòng của bạn</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 5 }}>
              {[1, 2, 3, 4, 5].map((value) => (
                <PrimaryButton
                  key={value}
                  title={value + '★'}
                  tone={rating === value ? 'primary' : 'ghost'}
                  onPress={() => setRating(value)}
                />
              ))}
            </View>
            <TextInput
              accessibilityLabel="Nhận xét sau khi thuê phòng"
              placeholder="Nhận xét (tùy chọn)"
              maxLength={3000}
              multiline
              value={comment}
              onChangeText={setComment}
              style={{
                padding: 12,
                color: '#17243B',
                backgroundColor: '#FFF',
                borderRadius: 8,
              }}
            />
            <PrimaryButton
              title="Gửi đánh giá"
              disabled={busy}
              onPress={() => void save()}
            />
          </>
        ))}
      {!!error && <Text accessibilityRole="alert">{error}</Text>}
    </View>
  );
}

export function PublicReviews({ roomId }: { roomId: string }) {
  const [rows, setRows] = useState<(Review & { id: string })[]>([]);
  const [page, setPage] = useState(1);
  const [more, setMore] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    void request<(Review & { id: string })[]>(
      '/public/rooms/' + roomId + '/reviews?limit=10&page=' + page,
    )
      .then((data) => {
        if (active) {
          setRows((previous) => (page === 1 ? data : [...previous, ...data]));
          setMore(data.length === 10);
          setError('');
        }
      })
      .catch((e) => {
        if (active && !(e instanceof BackendError && e.status === 404))
          setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [roomId, page]);
  return (
    <View style={{ gap: 8 }}>
      <Text style={hub.section}>Đánh giá từ người đã thuê</Text>
      {rows.map((row) => (
        <View key={row.id}>
          <Text>{'★'.repeat(row.rating)}</Text>
          <Text>{row.comment}</Text>
        </View>
      ))}
      {rows.length === 0 && !error && (
        <Text style={hub.subtitle}>Chưa có đánh giá công khai.</Text>
      )}
      {!!error && <Text accessibilityRole="alert">{error}</Text>}
      {more && (
        <PrimaryButton
          title="Xem thêm đánh giá"
          tone="ghost"
          onPress={() => {
            setMore(false);
            setPage((value) => value + 1);
          }}
        />
      )}
    </View>
  );
}
