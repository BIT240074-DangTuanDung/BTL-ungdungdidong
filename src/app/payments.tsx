import {
  useCallback,
  useEffect,
  useMemo,
  useState } from 'react';
import { FlatList,
  View,
} from 'react-native';
import { Text } from '@/components/Themed';
import { Card, PrimaryButton } from '@/components/ui';
import { hub } from '@/components/RoomHub';
import { useRental } from '@/context/RentalContext';
import { backendUrl, list, request } from '@/lib/backend';
import { calcInvoiceTotal, formatVnd } from '@/lib/format';
import { paymentMonth } from '@/lib/business';

type Payment = {
  id: string;
  amount: string | number;
  method: 'cash' | 'bank_transfer';
  reference?: string | null;
  note: string;
  status: 'pending' | 'confirmed' | 'rejected';
  confirmedAt: string | null;
  createdAt: string;
  recordedBy?: { fullName: string };
  invoice: { id: string; roomId: string; period: string };
};

export default function PaymentsScreen() {
  const store = useRental();
  const isHost = store.userRole === 'host';
  const invoices = store.invoices;
  const rooms = store.rooms;
  const [items, setItems] = useState<Payment[]>([]);
  const [loading, setLoading] = useState(false);
  const [savingId, setSavingId] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!backendUrl) { setError('Đối chiếu thanh toán cần kết nối máy chủ.'); return; }
    setLoading(true); setError('');
    try { setItems(await list<Payment>('/payments')); }
    catch (e) { setError(e instanceof Error ? e.message : 'Không tải được lịch sử thanh toán.'); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => {
    if (!backendUrl) return;
    let active = true;
    void list<Payment>('/payments').then(value => { if (active) setItems(value); })
      .catch(e => { if (active) setError(e instanceof Error ? e.message : 'Không tải được lịch sử thanh toán.'); });
    return () => { active = false; };
  }, []);

  const monthlyStats = useMemo(() => {
    if (isHost) return [];
    const stats = new Map<string, { confirmed: number; pending: number; pendingCount: number }>();
    const paymentsByInvoice = new Set(items.filter(payment => payment.status === 'confirmed').map(payment => payment.invoice.id));
    for (const invoice of invoices) {
      if (invoice.status !== 'paid' || !invoice.paidAt || paymentsByInvoice.has(invoice.id)) continue;
      const month = paymentMonth(invoice.paidAt);
      if (!month) continue;
      const row = stats.get(month) ?? { confirmed: 0, pending: 0, pendingCount: 0 };
      const room = rooms.find(item => item.id === invoice.roomId);
      row.confirmed += calcInvoiceTotal(invoice, room?.electricityRate ?? 0, room?.waterRate ?? 0);
      stats.set(month, row);
    }
    for (const payment of items) {
      if (!['pending', 'confirmed'].includes(payment.status)) continue;
      const month = paymentMonth(payment.status === 'confirmed' ? payment.confirmedAt ?? payment.createdAt : payment.createdAt);
      if (!month) continue;
      const row = stats.get(month) ?? { confirmed: 0, pending: 0, pendingCount: 0 };
      if (payment.status === 'confirmed') row.confirmed += Number(payment.amount);
      else { row.pending += Number(payment.amount); row.pendingCount += 1; }
      stats.set(month, row);
    }
    return [...stats.entries()].sort(([a], [b]) => b.localeCompare(a)).slice(0, 6);
  }, [isHost, items, invoices, rooms]);

  async function review(paymentId: string, status: 'confirmed' | 'rejected') {
    if (savingId) return;
    setSavingId(paymentId); setError('');
    try {
      await request(`/payments/${paymentId}/review`, 'PATCH', { status });
      await load();
      if (status === 'confirmed') await store.refresh();
    } catch (e) { setError(e instanceof Error ? e.message : 'Không cập nhật được báo cáo thanh toán.'); }
    finally { setSavingId(''); }
  }

  return <FlatList
    data={items}
    keyExtractor={item => item.id}
    refreshing={loading}
    onRefresh={() => void load()}
    contentContainerStyle={hub.page}
    ListHeaderComponent={<View style={{ gap: 10 }}>
      <Text style={hub.title}>{isHost ? 'Đối chiếu thanh toán' : 'Thống kê thanh toán'}</Text>
      <Text style={hub.subtitle}>{isHost ? 'Kiểm tra các báo cáo tiền mặt người thuê gửi và xác nhận khoản đã nhận.' : 'Đối chiếu tiền đã được chủ trọ xác nhận với các khoản bạn đã báo.'}</Text>
      {!!error && <Text accessibilityRole="alert" style={{ color: '#B42318' }}>{error}</Text>}
      {!isHost && monthlyStats.map(([month, row]) => <Card key={month}>
        <Text style={hub.section}>Tháng {month}</Text>
        <Text>Đã xác nhận: {formatVnd(row.confirmed)}</Text>
        {row.pendingCount > 0 && <Text>Đang chờ đối chiếu: {row.pendingCount} khoản · {formatVnd(row.pending)}</Text>}
      </Card>)}
      {isHost && items.some(item => item.status === 'pending') && <Text style={{ fontWeight: '700' }}>Có {items.filter(item => item.status === 'pending').length} báo cáo cần xử lý.</Text>}
    </View>}
    ListEmptyComponent={<Text>{loading ? 'Đang tải…' : isHost ? 'Chưa có báo cáo thanh toán.' : 'Chưa có dữ liệu thanh toán.'}</Text>}
    renderItem={({ item }) => <Card>
      <Text style={hub.section}>Phòng {store.roomById(item.invoice.roomId)?.code} · {item.invoice.period}</Text>
      <Text style={hub.price}>{formatVnd(Number(item.amount))}</Text>
      <Text>{item.method === 'cash' ? 'Tiền mặt' : 'Chuyển khoản'}{isHost && item.recordedBy?.fullName ? ` · Báo bởi ${item.recordedBy.fullName}` : ''}</Text>
      <Text style={hub.subtitle}>{item.status === 'pending' ? 'Người thuê báo đã trả · Chờ xác nhận' : item.status === 'confirmed' ? 'Đã xác nhận' : 'Chưa được xác nhận'} · {new Date(item.confirmedAt ?? item.createdAt).toLocaleString('vi-VN')}</Text>
      {!!item.note && <Text>{item.note}</Text>}
      {isHost && item.status === 'pending' && <View style={{ gap: 8, marginTop: 8 }}>
        <PrimaryButton title={savingId === item.id ? 'Đang lưu…' : 'Xác nhận đã nhận tiền'} disabled={!!savingId} onPress={() => void review(item.id, 'confirmed')} />
        <PrimaryButton title="Chưa xác nhận khoản này" tone="ghost" disabled={!!savingId} onPress={() => void review(item.id, 'rejected')} />
      </View>}
    </Card>}
  />;
}
