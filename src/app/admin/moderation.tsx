import {
  useCallback,
  useEffect,
  useState } from 'react';
import { Alert,
  ScrollView,
  View,
} from 'react-native';
import { Text } from '@/components/Themed';
import { Card, PrimaryButton } from '@/components/ui';
import { useRental } from '@/context/RentalContext';
import { backendUrl, list, request } from '@/lib/backend';

type Report = { id: string; reason: string; status: 'pending' | 'investigating' | 'resolved' | 'dismissed'; room: { code: string; property: { name: string } }; reporter: { fullName: string; username: string } };
type Review = { id: string; rating: number; comment: string; hiddenAt: string | null; tenant: { fullName: string }; room: { code: string } };
const reportStatuses: Record<Report['status'], string> = {
  pending: 'Chờ xử lý', investigating: 'Đang xử lý', resolved: 'Đã giải quyết', dismissed: 'Đã bỏ qua',
};
export default function AdminModerationScreen() {
  const store = useRental(); const [section, setSection] = useState<'reports' | 'reviews'>('reports'); const [reports, setReports] = useState<Report[]>([]); const [reviews, setReviews] = useState<Review[]>([]); const [busy, setBusy] = useState(false); const [error, setError] = useState('');
  const reload = useCallback(async () => { if (!backendUrl || store.currentUser?.role !== 'admin') return; setError(''); try { const [reportRows, reviewRows] = await Promise.all([list<Report>('/admin/reports'), list<Review>('/admin/reviews')]); setReports(reportRows); setReviews(reviewRows); } catch (e) { setError(e instanceof Error ? e.message : 'Không tải được dữ liệu kiểm duyệt.'); } }, [store.currentUser]);
  useEffect(() => {
    if (!backendUrl || store.currentUser?.role !== 'admin') return;
    let active = true;
    void Promise.all([list<Report>('/admin/reports'), list<Review>('/admin/reviews')]).then(([reportRows, reviewRows]) => { if (active) { setReports(reportRows); setReviews(reviewRows); } }).catch(e => { if (active) setError(e instanceof Error ? e.message : 'Không tải được dữ liệu kiểm duyệt.'); });
    return () => { active = false; };
  }, [store.currentUser?.role]);
  const decideReport = async (report: Report, status: 'investigating' | 'resolved' | 'dismissed') => { if (busy) return; setBusy(true); try { await request(`/admin/reports/${report.id}`, 'PATCH', { status, resolutionNote: '' }); await reload(); Alert.alert('Đã xử lý', 'Trạng thái báo cáo đã được lưu.'); } catch (e) { setError(e instanceof Error ? e.message : 'Không lưu được quyết định.'); } finally { setBusy(false); } };
  const moderateReview = async (review: Review, hidden: boolean) => { if (busy) return; setBusy(true); try { await request(`/admin/reviews/${review.id}`, 'PATCH', { hidden, moderationReason: hidden ? 'Ẩn theo quyết định quản trị.' : '' }); await reload(); } catch (e) { setError(e instanceof Error ? e.message : 'Không lưu được thay đổi.'); } finally { setBusy(false); } };
  if (store.currentUser?.role !== 'admin') return <Text style={{ padding: 20 }}>Chỉ quản trị viên được truy cập.</Text>;
  return <ScrollView contentContainerStyle={{ padding: 18, gap: 14 }}><Text style={{ fontSize: 24, fontWeight: '800' }}>Kiểm duyệt</Text>
    <View style={{ flexDirection: 'row', gap: 8 }}><PrimaryButton title="Báo cáo" tone={section === 'reports' ? 'primary' : 'ghost'} onPress={() => setSection('reports')} /><PrimaryButton title="Đánh giá" tone={section === 'reviews' ? 'primary' : 'ghost'} onPress={() => setSection('reviews')} /></View>
    <PrimaryButton title={busy ? 'Đang tải…' : 'Tải lại'} disabled={busy} tone="ghost" onPress={() => void reload()} />{!!error && <Text accessibilityRole="alert">{error}</Text>}
    {section === 'reports' ? reports.map(item => <Card key={item.id}><Text style={{ fontWeight: '800' }}>Phòng {item.room.code} · {item.room.property.name}</Text><Text>Báo bởi: {item.reporter.fullName} ({item.reporter.username})</Text><Text>{item.reason}</Text><Text>Trạng thái: {reportStatuses[item.status] ?? 'Chưa rõ trạng thái'}</Text>{item.status !== 'resolved' && item.status !== 'dismissed' && <View style={{ gap: 8, marginTop: 8 }}><PrimaryButton title="Đang điều tra" tone="ghost" disabled={busy} onPress={() => void decideReport(item, 'investigating')} /><PrimaryButton title="Đã xử lý" disabled={busy} onPress={() => void decideReport(item, 'resolved')} /><PrimaryButton title="Bỏ qua" tone="danger" disabled={busy} onPress={() => void decideReport(item, 'dismissed')} /></View>}</Card>) : reviews.map(item => <Card key={item.id}><Text style={{ fontWeight: '800' }}>Phòng {item.room.code} · {'★'.repeat(item.rating)}</Text><Text>{item.tenant.fullName}</Text><Text>{item.comment || 'Không có nhận xét.'}</Text><Text>Trạng thái: {item.hiddenAt ? 'Đang ẩn' : 'Đang hiển thị'}</Text><PrimaryButton title={item.hiddenAt ? 'Hiện lại đánh giá' : 'Ẩn đánh giá'} tone={item.hiddenAt ? 'primary' : 'danger'} disabled={busy} onPress={() => void moderateReview(item, !item.hiddenAt)} /></Card>)}
    {!busy && !(section === 'reports' ? reports.length : reviews.length) && <Text>Không có mục nào trong phần này.</Text>}
  </ScrollView>;
}
