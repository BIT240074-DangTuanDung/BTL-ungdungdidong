import { actionAlert } from '@/lib/action-feedback';
import {
  router,
  useLocalSearchParams } from 'expo-router';
import { useEffect, useRef,
  useState } from 'react';
import { ScrollView,
  StyleSheet,
  } from 'react-native';

import { Text,
  View,
  useThemeColor,
  TextInput,
} from '@/components/Themed';
import { Card, PrimaryButton, StatusBadge } from '@/components/ui';
import { useRental } from '@/context/RentalContext';
import { calcInvoiceTotal, formatDate, formatPeriod, formatVnd } from '@/lib/format';
import { createId } from '@/lib/ids';
import { backendUrl, request } from '@/lib/backend';
import { useUnsavedChanges } from '@/hooks/useUnsavedChanges';

type LatePaymentReason = { id: string; reason: string; status: 'pending' | 'accepted' | 'rejected'; decisionNote?: string | null; submittedAt: string };
type PaymentReport = { id: string; amount: string | number; status: 'pending' | 'confirmed' | 'rejected'; note: string; createdAt: string };

export default function InvoiceDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const store = useRental();
  const reportLock = useRef(false);
  const statusLock = useRef(false);
  const [saving, setSaving] = useState(false);
  const [paymentNote, setPaymentNote] = useState('');
  const [paymentKey, setPaymentKey] = useState(() => createId('payment'));
  const [paymentReport, setPaymentReport] = useState<PaymentReport | null>(null);
  const [reportBusy, setReportBusy] = useState(false);
  const [reportError, setReportError] = useState('');
  const [lateReason, setLateReason] = useState('');
  const [lateReasonDecisionNote, setLateReasonDecisionNote] = useState('');
  const [explanation, setExplanation] = useState<LatePaymentReason | null>(null);
  const [reasonBusy, setReasonBusy] = useState(false);
  const [reasonError, setReasonError] = useState('');
  useUnsavedChanges(!!(paymentNote || lateReason || lateReasonDecisionNote), saving || reportBusy || reasonBusy);
  const invoice = store.invoices.find((item) => item.id === id);
  const muted = useThemeColor({}, 'muted');

  useEffect(() => {
    if (!backendUrl || !id) return;
    let active = true;
    void Promise.resolve().then(() => request<LatePaymentReason | null>(`/invoices/${id}/late-payment-reason`))
      .then(value => { if (active) setExplanation(value); })
      .catch(error => { if (active) setReasonError(error instanceof Error ? error.message : 'Chưa tải được phần giải trình.'); });
    return () => { active = false; };
  }, [id]);

  useEffect(() => {
    if (!backendUrl || !id || store.userRole !== 'tenant') return;
    let active = true;
    void request<PaymentReport | null>(`/invoices/${id}/payment-report`)
      .then(value => {
        if (!active) return;
        setPaymentReport(value);
        if (value?.status === 'rejected') setPaymentKey(createId('payment'));
      })
      .catch(error => { if (active) setReportError(error instanceof Error ? error.message : 'Chưa tải được trạng thái đối chiếu.'); });
    return () => { active = false; };
  }, [id, store.userRole]);

  if (!invoice || (store.userRole !== 'host' && invoice.tenantId !== store.currentTenantId)) {
    return (
      <View style={styles.container}>
        <Text accessibilityRole={store.dataError ? 'alert' : undefined}>{store.dataLoading
          ? 'Đang tải hóa đơn…' : store.dataError || 'Không tìm thấy hóa đơn.'}</Text>
      </View>
    );
  }

  const room = store.roomById(invoice.roomId);
  const tenant = store.tenantById(invoice.tenantId);
  const kwh = Math.max(0, invoice.electricityNew - invoice.electricityOld);
  const m3 = Math.max(0, invoice.waterNew - invoice.waterOld);
  const elec = kwh * (invoice.electricityRate ?? room?.electricityRate ?? 0);
  const water = m3 * (invoice.waterRate ?? room?.waterRate ?? 0);
  const total = calcInvoiceTotal(invoice, room?.electricityRate ?? 0, room?.waterRate ?? 0);
  const isLate = !!invoice.dueDate && invoice.dueDate < new Date().toISOString().slice(0, 10);

  async function sendLateReason() {
    if (lateReason.trim().length < 10 || reasonBusy) { setReasonError('Hãy nhập lý do ít nhất 10 ký tự.'); return; }
    setReasonBusy(true); setReasonError('');
    try {
      const created = await request<LatePaymentReason>(`/invoices/${invoice!.id}/late-payment-reason`, 'POST', { reason: lateReason.trim() });
      setExplanation(created); setLateReason('');
    } catch (error) { setReasonError(error instanceof Error ? error.message : 'Chưa gửi được lý do.'); }
    finally { setReasonBusy(false); }
  }

  async function reviewLateReason(status: 'accepted' | 'rejected') {
    if (reasonBusy || !explanation) return;
    setReasonBusy(true); setReasonError('');
    try {
      const updated = await request<LatePaymentReason>(`/invoices/${invoice!.id}/late-payment-reason`, 'PATCH', { status, decisionNote: lateReasonDecisionNote.trim() });
      setExplanation(updated);
      if (status === 'accepted') actionAlert('Đã chấp nhận', 'Đã ghi nhận quyết định chấp nhận giải trình.');
    } catch (error) { setReasonError(error instanceof Error ? error.message : 'Chưa lưu được quyết định.'); }
    finally { setReasonBusy(false); }
  }

  async function reportCashPayment() {
    if (reportLock.current || reportBusy) return;
    reportLock.current = true;
    setReportBusy(true); setReportError('');
    try {
      const created = await request<PaymentReport>(`/invoices/${invoice!.id}/payment-report`, 'POST', {
        idempotencyKey: paymentKey,
        note: paymentNote.trim(),
      });
      setPaymentReport(created);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Chưa gửi được báo cáo thanh toán.';
      try {
        const latest = await request<PaymentReport | null>(`/invoices/${invoice!.id}/payment-report`);
        if (latest) {
          setPaymentReport(latest);
          if (latest.status === 'rejected') setPaymentKey(createId('payment'));
          setReportError(latest.status === 'pending' ? 'Báo cáo đã được lưu và đang chờ chủ trọ xác nhận.' : '');
          return;
        }
      } catch { /* Preserve the original send error when the status cannot be refreshed. */ }
      setReportError(message);
    }
    finally { reportLock.current = false; setReportBusy(false); }
  }

  async function refreshPaymentReport() {
    if (!id || reportBusy) return;
    setReportBusy(true); setReportError('');
    try {
      const value = await request<PaymentReport | null>(`/invoices/${id}/payment-report`);
      setPaymentReport(value);
      if (value?.status === 'rejected') setPaymentKey(createId('payment'));
    } catch (error) { setReportError(error instanceof Error ? error.message : 'Chưa tải được trạng thái đối chiếu.'); }
    finally { setReportBusy(false); }
  }

  const updateStatus = async (status: 'paid' | 'overdue') => {
    if (statusLock.current) return;
    statusLock.current = true;
    setSaving(true);
    try {
      await store.setInvoiceStatus(invoice.id, status, status === 'paid' ? { method: 'cash', idempotencyKey: paymentKey, note: paymentNote } : undefined);
      actionAlert('Đã cập nhật', status === 'paid' ? 'Đã ghi nhận chủ trọ xác nhận nhận tiền mặt.' : 'Hóa đơn đã được đánh dấu quá hạn.');
    } catch (error) {
      actionAlert('Chưa cập nhật được', error instanceof Error ? error.message : 'Kiểm tra kết nối rồi thử lại.');
    } finally {
      statusLock.current = false;
      setSaving(false);
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      <View style={styles.head}>
        <Text style={styles.title}>
          {room?.code} · {formatPeriod(invoice.period)}
        </Text>
        <StatusBadge kind="invoice" status={invoice.status} />
      </View>
      <Text style={{ color: muted }}>{tenant?.fullName ?? (invoice.tenantId === store.currentTenantId ? store.currentUser?.fullName : undefined)}</Text>
      <Card>
        {invoice.promotion && <>
          <Row label="Tiền phòng gốc" value={formatVnd(Number(invoice.promotion.originalRent))} />
          <Row label={invoice.promotion.application.title} value={'−' + formatVnd(Number(invoice.promotion.discountAmount))} />
        </>}
        <Row label={invoice.promotion ? 'Tiền phòng sau giảm' : 'Tiền phòng'} value={formatVnd(invoice.rent)} />
        <Row label={`Điện (${kwh} kWh)`} value={formatVnd(elec)} />
        <Row label={`Nước (${m3} m³)`} value={formatVnd(water)} />
        <Row label={invoice.otherNote || 'Khoản khác'} value={formatVnd(invoice.other)} />
        <Row label="Tổng cộng" value={formatVnd(total)} strong />
      </Card>

      <Text style={{ color: muted }}>Thanh toán trực tiếp theo thỏa thuận. Chủ trọ xác nhận sau khi nhận tiền.</Text>
      <Text style={{ color: muted }}>Tạo ngày {formatDate(invoice.createdAt)}</Text>
      {invoice.dueDate ? <Text style={{ color: muted }}>Hạn thanh toán: {new Date(invoice.dueDate).toLocaleDateString('vi-VN')}</Text> : null}
      {invoice.paidAt ? <Text style={{ color: muted }}>Đã thu {formatDate(invoice.paidAt)}</Text> : null}
      {store.userRole === 'tenant' && invoice.status !== 'paid' && backendUrl && <Card>
        <Text style={styles.section}>Đối chiếu tiền mặt</Text>
        <Text style={{ color: muted }}>Nếu bạn đã giao tiền mặt nhưng hóa đơn chưa được cập nhật, hãy báo để chủ trọ kiểm tra. Hóa đơn chỉ chuyển sang đã thanh toán sau khi chủ trọ xác nhận.</Text>
        {paymentReport?.status === 'pending' ? <Text style={{ fontWeight: '700' }}>Bạn đã báo {formatVnd(Number(paymentReport.amount))}; đang chờ chủ trọ xác nhận.</Text> : paymentReport?.status === 'rejected' ? <Text style={{ fontWeight: '700', color: '#B42318' }}>Báo cáo trước chưa được xác nhận. Hãy liên hệ chủ trọ để đối chiếu trực tiếp.</Text> : null}
        {paymentReport?.status === 'confirmed' && <Text style={{ fontWeight: '700' }}>Chủ trọ đã xác nhận khoản tiền bạn báo.</Text>}
        {paymentReport?.status === 'pending' && <PrimaryButton title={reportBusy ? 'Đang kiểm tra…' : 'Kiểm tra phản hồi chủ trọ'} tone="ghost" disabled={reportBusy} onPress={() => void refreshPaymentReport()} />}
        {!paymentReport || paymentReport.status === 'rejected' ? <>
          <TextInput value={paymentNote} onChangeText={setPaymentNote} placeholder="Ghi chú: ngày/giờ giao tiền, người nhận…" style={styles.input} />
          <PrimaryButton title={reportBusy ? 'Đang gửi…' : 'Báo đã giao tiền mặt'} disabled={reportBusy} onPress={() => void reportCashPayment()} />
        </> : null}
        {reportError ? <Text accessibilityRole="alert" style={{ color: '#B42318' }}>{reportError}</Text> : null}
      </Card>}
      {backendUrl && isLate && invoice.status !== 'paid' && <Card>
        <Text style={styles.section}>Giải trình hóa đơn quá hạn</Text>
        <Text style={{ color: muted }}>Nếu chưa thể thanh toán, bạn có thể gửi lý do để chủ trọ xem xét khi kiểm tra hóa đơn.</Text>
        {explanation ? <>
          <Text>{explanation.reason}</Text>
          <Text style={{ fontWeight: '700' }}>{explanation.status === 'pending' ? 'Đang chờ chủ trọ xem xét' : explanation.status === 'accepted' ? 'Lý do đã được chấp nhận' : 'Lý do đã bị từ chối'}</Text>
          {explanation.decisionNote ? <Text>Phản hồi: {explanation.decisionNote}</Text> : null}
          {store.userRole === 'host' && explanation.status === 'pending' && <>
            <TextInput value={lateReasonDecisionNote} onChangeText={setLateReasonDecisionNote} placeholder="Ghi chú cho người thuê (không bắt buộc)" style={styles.input} />
            <PrimaryButton title="Chấp nhận lý do" disabled={reasonBusy} onPress={() => void reviewLateReason('accepted')} />
            <PrimaryButton title="Từ chối lý do" tone="ghost" disabled={reasonBusy} onPress={() => void reviewLateReason('rejected')} />
          </>}
        </> : store.userRole === 'tenant' ? <>
          <TextInput value={lateReason} onChangeText={setLateReason} placeholder="Nhập lý do chưa thanh toán" multiline style={[styles.input, { minHeight: 80, textAlignVertical: 'top' }]} />
          <PrimaryButton title={reasonBusy ? 'Đang gửi…' : 'Gửi lý do cho chủ trọ'} disabled={reasonBusy} onPress={() => void sendLateReason()} />
        </> : <Text>Người thuê chưa gửi lý do.</Text>}
        {reasonError ? <Text accessibilityRole="alert" style={{ color: '#B42318' }}>{reasonError}</Text> : null}
      </Card>}
      <PrimaryButton title="Xem lịch sử thanh toán" tone="ghost" onPress={() => router.push('/payments')} />
      {store.userRole === 'host' && invoice.status !== 'paid' ? (
        <>
          <Text style={styles.section}>Xác nhận đã nhận tiền mặt</Text>
          <TextInput value={paymentNote} onChangeText={setPaymentNote} placeholder="Ghi chú (không bắt buộc)" style={styles.input} />
          <PrimaryButton title={saving ? 'Đang lưu…' : 'Đánh dấu đã thu'} disabled={saving} onPress={() => void updateStatus('paid')} />
          {invoice.status !== 'overdue' ? (
            <PrimaryButton title="Đánh dấu quá hạn" tone="ghost" disabled={saving} onPress={() => void updateStatus('overdue')} />
          ) : null}
        </>
      ) : null}
    </ScrollView>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <View style={styles.row}>
      <Text style={strong ? styles.strong : undefined}>{label}</Text>
      <Text style={strong ? styles.strong : undefined}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    padding: 16,
    gap: 12,
  },
  head: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: 'transparent',
    gap: 8,
  },
  title: {
    fontSize: 22,
    fontWeight: '800',
    flex: 1,
  },
  section: {
    fontSize: 16,
    fontWeight: '800',
  },
  input: { borderWidth: 1, borderColor: '#D5DEEA', borderRadius: 12, padding: 12, marginBottom: 4 },
  qrCode: {
    width: 200,
    height: 200,
    backgroundColor: '#fff',
    borderRadius: 8,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    backgroundColor: 'transparent',
  },
  strong: {
    fontWeight: '800',
    fontSize: 16,
  },
});
