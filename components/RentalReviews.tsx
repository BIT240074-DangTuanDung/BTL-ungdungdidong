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
import { useSaveAction } from '@/hooks/useSaveAction';

type Review = { rating: number; comment: string };
type ReviewView = { review: Review | null; tenancyId?: string };

export function ContractReview({ contractId, eager = false }: { contractId: string; eager?: boolean }) {
  return <ReviewEditor key={contractId} id={contractId} eager={eager} />;
}

export function TenancyReview({ roomId }: { roomId: string }) {
  return <ReviewEditor key={roomId} id={roomId} eager resident />;
}

function ReviewEditor({ id, eager, resident = false }: { id: string; eager: boolean; resident?: boolean }) {
  const path = resident ? '/v1/tenancies/rooms/' + encodeURIComponent(id) + '/my-review' : '/me/reviews/' + encodeURIComponent(id);
  const [view, setView] = useState<ReviewView>();
  const [rating, setRating] = useState(resident ? 0 : 5);
  const [comment, setComment] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState(false);
  const [loading, setLoading] = useState(eager);
  const { saving: busy, save: run } = useSaveAction(setError);
  const show = () => run(async () => {
    setError('');
    setView(await loadReview(path, resident));
  });
  useEffect(() => {
    if (!eager) return;
    let active = true;
    void loadReview(path, resident).then(data => {
      if (active) setView(data);
    }, failure => {
      if (active) setError(failure instanceof Error ? failure.message : 'Chưa tải được đánh giá.');
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [path, eager, resident]);
  const save = () => run(async () => {
    if (!view || (resident && (!view.tenancyId || !comment.trim() || !rating))) return;
    setError('');
    try {
      const review = await request<Review>(resident ? path : '/reviews', 'POST', {
        ...(resident ? { tenancyId: view.tenancyId } : { contractId: id }), rating, comment: comment.trim(),
      });
      setView({ ...view, review });
      setSuccess(true);
    } catch (failure) {
      if (failure instanceof BackendError && failure.code === 'REVIEW_ALREADY_SUBMITTED') {
        setView(await loadReview(path, resident));
      }
      throw failure;
    }
  });
  const review = view?.review;
  return (
    <View style={{ gap: 8 }}>
      {!view && (
        <PrimaryButton
          title={busy || loading ? 'Đang tải đánh giá…' : error ? 'Tải lại đánh giá' : 'Đánh giá của tôi'}
          disabled={busy || loading}
          tone="ghost"
          onPress={() => void show()}
        />
      )}
      {view &&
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
                  disabled={busy}
                  tone={rating === value ? 'primary' : 'ghost'}
                  onPress={() => setRating(value)}
                />
              ))}
            </View>
            <TextInput
              accessibilityLabel="Nhận xét sau khi thuê phòng"
              placeholder={resident ? 'Nhập nhận xét về phòng trọ' : 'Nhận xét (tùy chọn)'}
              maxLength={3000}
              multiline
              value={comment}
              editable={!busy}
              onChangeText={setComment}
              style={{
                padding: 12,
                color: '#17243B',
                backgroundColor: '#FFF',
                borderRadius: 8,
              }}
            />
            <PrimaryButton
              title={busy ? 'Đang gửi đánh giá…' : 'Gửi đánh giá'}
              disabled={busy || (resident && (!rating || !comment.trim()))}
              onPress={() => void save()}
            />
          </>
        ))}
      {!!error && <Text accessibilityRole="alert">{error}</Text>}
      {success && <Text accessibilityLiveRegion="polite">Đã gửi đánh giá phòng trọ.</Text>}
    </View>
  );
}

async function loadReview(path: string, resident: boolean): Promise<ReviewView> {
  if (resident) return request<ReviewView>(path);
  return { review: await request<Review | null>(path) };
}

export function PublicReviews({ roomId, resident = false }: { roomId: string; resident?: boolean }) {
  const [rows, setRows] = useState<(Review & { id: string })[]>([]);
  const [page, setPage] = useState(1);
  const [more, setMore] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    const base = resident ? '/v1/tenancies/rooms/' : '/public/rooms/';
    void request<(Review & { id: string })[]>(base + encodeURIComponent(roomId) + '/reviews?limit=10&page=' + page)
      .then((data) => {
        if (active) {
          setRows((previous) => (page === 1 ? data : [...previous, ...data]));
          setMore(data.length === 10);
          setError('');
        }
      })
      .catch((e) => {
        if (active && (resident || !(e instanceof BackendError && e.status === 404)))
          setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [roomId, page, resident]);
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

type PropertyReviewPage = { entries: (Review & { id: string })[]; average: number | null; count: number; hasMore: boolean };

export function PropertyReviews({ propertyId, canReport }: { propertyId: string; canReport: boolean }) {
  const [page, setPage] = useState(1);
  const [data, setData] = useState<PropertyReviewPage>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [report, setReport] = useState('');
  const [reason, setReason] = useState('');
  const [notice, setNotice] = useState('');
  const { saving, save } = useSaveAction(setError);
  useEffect(() => {
    let active = true;
    void request<PropertyReviewPage>(`/v1/public/properties/${encodeURIComponent(propertyId)}/reviews?page=${page}&limit=5`)
      .then(result => {
        if (active) {
          setData(result);
          setError('');
        }
      }).catch(() => { if (active) setError('Chưa tải được đánh giá khu trọ.'); });
    return () => { active = false; };
  }, [propertyId, page, retry]);

  return <View style={{ gap: 8 }}>
    <Text style={hub.section}>Đánh giá khu trọ</Text>
    <Text>{data ? data.count ? `${data.average?.toFixed(1)}/5 · ${data.count} lượt đánh giá` : 'Chưa có đánh giá công khai.'
      : 'Đang tải đánh giá…'}</Text>
    {data?.entries.map(row => <View key={row.id} style={{ gap: 4 }}>
      <Text>{'★'.repeat(row.rating)} · Người đã thuê</Text>
      {!!row.comment && <Text>{row.comment}</Text>}
      {canReport && <PrimaryButton title="Báo cáo đánh giá" tone="ghost" disabled={saving}
        onPress={() => { setReport(row.id); setReason(''); setNotice(''); setError(''); }} />}
      {report === row.id && canReport && <>
        <TextInput accessibilityLabel="Lý do báo cáo đánh giá" value={reason} onChangeText={setReason}
          placeholder="Nhập lý do báo cáo" maxLength={2000} editable={!saving} />
        <PrimaryButton title={saving ? 'Đang gửi…' : 'Gửi báo cáo'} disabled={saving || reason.trim().length < 5}
          onPress={() => void save(async () => {
            await request('/reviews/' + row.id + '/report', 'POST', { reason: reason.trim() });
            setReport('');
            setNotice('Đã gửi báo cáo để Admin xem xét.');
          })} />
        <PrimaryButton title="Hủy báo cáo" tone="ghost" disabled={saving} onPress={() => setReport('')} />
      </>}
    </View>)}
    {!!notice && <Text accessibilityLiveRegion="polite">{notice}</Text>}
    {!!error && <><Text accessibilityRole="alert">{error}</Text>
      {!report && <PrimaryButton title="Thử tải lại đánh giá" tone="ghost" onPress={() => setRetry(value => value + 1)} />}</>}
    {page > 1 && <PrimaryButton title="Trang đánh giá trước" tone="ghost" onPress={() => setPage(value => value - 1)} />}
    {data?.hasMore && <PrimaryButton title="Trang đánh giá sau" tone="ghost" onPress={() => setPage(value => value + 1)} />}
  </View>;
}
