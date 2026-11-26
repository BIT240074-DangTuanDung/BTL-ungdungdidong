import { useCallback, useRef, useState } from 'react';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { ActivityIndicator, KeyboardAvoidingView, Modal, Platform, ScrollView, StyleSheet, View } from 'react-native';
import ContractTermsPanel from '@/components/ContractTermsPanel';
import ContractSigningPanel from '@/components/ContractSigningPanel';
import { Text, TextInput } from '@/components/Themed';
import { Card, FieldLabel, PrimaryButton } from '@/components/ui';
import { useRental } from '@/context/RentalContext';
import { BackendError, backendUrl, request } from '@/lib/backend';
import { formatVnd } from '@/lib/format';
import type { ContractDetail } from '@/lib/types';

const dayKey = (iso: string) => iso.slice(0, 10);
const displayDay = (iso: string) => dayKey(iso).split('-').reverse().join('/');
const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());

function message(error: unknown, fallback: string) {
  if (error instanceof BackendError) {
    if (error.status === 401) return 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.';
    if (error.status === 403 || error.status === 404) return 'Bạn không có quyền truy cập hoặc hợp đồng không còn khả dụng.';
    if (error.status === 409) return 'Hợp đồng đã thay đổi hoặc chưa đủ điều kiện. Hãy tải lại và kiểm tra ngày kết thúc.';
  }
  return fallback;
}

export default function ContractDetails() {
  const { id, signing } = useLocalSearchParams<{ id: string; signing?: string }>();
  const store = useRental();
  const host = store.userRole === 'host';
  const [loaded, setLoaded] = useState<{ key: string; contract: ContractDetail; }>();
  const [finishedLoad, setFinishedLoad] = useState<string>();
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [endOpen, setEndOpen] = useState(false);
  const [reason, setReason] = useState('');
  const lock = useRef(false);
  const key = (store.currentUser?.id ?? '') + ':' + id;
  const loadKey = key + ':' + attempt;
  const loading = !!backendUrl && !!id && finishedLoad !== loadKey;
  const current = loaded?.key === key ? loaded.contract : undefined;

  useFocusEffect(useCallback(() => {
    if (!backendUrl || !id) return;
    let mounted = true;
    setFinishedLoad(undefined);
    setError('');
    void request<ContractDetail>('/contracts/' + encodeURIComponent(id)).then(contract => {
      if (mounted) setLoaded({ key, contract });
    }).catch(failure => {
      if (!mounted) return;
      if (failure instanceof BackendError && [401, 403, 404].includes(failure.status)) setLoaded(undefined);
      setError(message(failure, 'Chưa tải được hợp đồng. Kiểm tra kết nối và thử lại.'));
    }).finally(() => { if (mounted) setFinishedLoad(loadKey); });
    return () => { mounted = false; };
  }, [id, key, loadKey]));

  const local = !backendUrl ? store.contracts.find(item => item.id === id) : undefined;
  const contract = current ?? local;
  const room = contract ? store.roomById(contract.roomId) : undefined;
  const code = current?.room.code ?? room?.code ?? '—';
  const tenant = current?.tenant.fullName ?? (contract ? store.tenantById(contract.tenantId)?.fullName : undefined);
  const effectiveDay = today();
  const closeDay = current?.endDate ? dayKey(current.endDate) : effectiveDay;
  const canEnd = !!current?.active && !current.versioned && closeDay > dayKey(current.startDate) && closeDay <= effectiveDay;

  async function perform(action: 'acknowledgment' | 'end') {
    if (!current || current.versioned || lock.current) return;
    if (action === 'end' && (!canEnd || reason.trim().length < 3)) return;
    lock.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const path = '/contracts/' + encodeURIComponent(current.id);
      if (action === 'end') {
        const result = await request<{ active: boolean; endDate: string }>(path + '/end', 'POST', { endDate: closeDay, reason: reason.trim() });
        setLoaded({ key, contract: { ...current, active: result.active, endDate: result.endDate } });
        setEndOpen(false);
        setReason('');
        setNotice('Đã ghi nhận kết thúc hợp đồng.');
        void store.refresh().catch(() => undefined);
      } else {
        const result = await request<{ acknowledgedAt: string }>(path + '/acknowledgment', 'POST', {});
        setLoaded({ key, contract: { ...current, acknowledgedAt: result.acknowledgedAt } });
        setNotice('Đã lưu xác nhận của bạn.');
      }
    } catch (failure) {
      if (failure instanceof BackendError && [401, 403, 404].includes(failure.status)) {
        setLoaded(undefined);
        setEndOpen(false);
      }
      setError(message(failure, 'Chưa thể xác nhận kết quả. Hãy tải lại hợp đồng trước khi thử lại.'));
      setEndOpen(false);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  const signingPanel = current && store.currentUser && (host || store.userRole === 'tenant') &&
    <ContractSigningPanel key={['signing', key, signing].join(':')} id={current.id} host={host} />;

  return <ScrollView contentContainerStyle={styles.page}>
    {loading ? <ActivityIndicator color="#0866D9" accessibilityLabel="Đang tải chi tiết hợp đồng" /> : null}
    {error ? <Card><Text accessibilityRole="alert" style={styles.error}>{error}</Text>
      <PrimaryButton title="Tải lại hợp đồng" tone="ghost" onPress={() => setAttempt(value => value + 1)} /></Card> : null}
    {notice ? <Text accessibilityLiveRegion="polite" style={styles.success}>{notice}</Text> : null}
    {!contract && !loading && !error ? <Card><Text>Không tìm thấy hợp đồng.</Text></Card> : null}
    {signing && signingPanel}
    {contract ? <Card>
      <Text style={styles.title}>Phòng {code}</Text>
      {current ? <><Text>{current.room.property.name}</Text><Text>{current.room.property.address}</Text></> : null}
      {tenant ? <Text>Người thuê: {tenant}</Text> : null}
      <Text>Bắt đầu: {displayDay(contract.startDate)}</Text>
      <Text>Kết thúc: {contract.endDate ? displayDay(contract.endDate) : 'Chưa ấn định'}</Text>
      <Text>Tiền thuê: {formatVnd(Number(contract.monthlyRent))}/tháng</Text>
      {contract.promotion && <Card>
        <Text>{contract.promotion.title} · {contract.promotion.discountPeriods ?? 1} kỳ từ {contract.promotion.period}</Text>
        <Text>Giảm tiền thuê {formatVnd(Number(contract.promotion.discountAmount))} mỗi kỳ ưu đãi</Text>
        <Text>Tiền thuê mỗi kỳ được giảm {formatVnd(Number(contract.promotion.originalRent) - Number(contract.promotion.discountAmount))}</Text>
        {!!contract.promotion.conditionsSnapshot && <Text>{contract.promotion.conditionsSnapshot}</Text>}
      </Card>}
      <Text>Tiền cọc ghi trên hợp đồng: {formatVnd(Number(contract.deposit))}</Text>
      <Text style={(contract.activation?.canInvoice ?? contract.active) ? styles.success : undefined}>
        {contract.activation?.message ?? (contract.active ? 'Đang hiệu lực' : 'Đã kết thúc')}
      </Text>
      {current && !current.versioned ? <Text>{current.acknowledgedAt ? 'Đã xác nhận nhận hợp đồng ngày ' + displayDay(current.acknowledgedAt) : 'Chưa xác nhận nhận hợp đồng'}</Text> : null}
      {current?.active && !current.versioned && store.userRole === 'tenant' && !current.acknowledgedAt ? <>
        <Text>Thỏa thuận và ký kết thực hiện trực tiếp với chủ trọ.</Text>
        <PrimaryButton title={busy ? 'Đang lưu…' : 'Xác nhận đã nhận hợp đồng'} disabled={busy || loading || !!error} onPress={() => void perform('acknowledgment')} />
      </> : null}
      {current?.active && host ? <>
        <PrimaryButton title="Lập hóa đơn" onPress={() => router.push({ pathname: '/invoice/new', params: { roomId: current.roomId } })} />
        {canEnd ? <PrimaryButton title="Ghi nhận kết thúc hợp đồng" tone="danger" disabled={loading || busy || !!error} onPress={() => setEndOpen(true)} />
          : !current.versioned && <Text>Có thể ghi nhận kết thúc sau ngày bắt đầu và từ ngày kết thúc đã thỏa thuận.</Text>}
      </> : null}
    </Card> : null}
    {!signing && signingPanel}
    {current?.termsAvailable && store.currentUser && (host || store.userRole === 'tenant') ?
      <ContractTermsPanel key={key} contract={current} party={host ? 'HOST' : 'TENANT'} actorId={store.currentUser.id}
        onUpdated={refreshStore => {
          setAttempt(value => value + 1);
          if (refreshStore) void store.refresh().catch(() => undefined);
        }} /> : null}
    <Modal visible={endOpen && !current?.versioned} transparent animationType="fade" onRequestClose={() => { if (!busy) setEndOpen(false); }}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.backdrop}>
        <View accessibilityViewIsModal style={styles.dialog}>
          <Text style={styles.title}>Xác nhận kết thúc hợp đồng</Text>
          <Text>Ngày kết thúc: {displayDay(closeDay)}. Chỉ xác nhận khi người thuê đã bàn giao phòng.</Text>
          <FieldLabel>Lý do kết thúc</FieldLabel>
          <TextInput accessibilityLabel="Lý do kết thúc" style={styles.input} value={reason} onChangeText={setReason}
            placeholder="Ví dụ: Đã bàn giao phòng theo thỏa thuận" placeholderTextColor="#687385" maxLength={2000} multiline editable={!busy} />
          <PrimaryButton title={busy ? 'Đang lưu…' : 'Xác nhận kết thúc'} tone="danger" disabled={busy || reason.trim().length < 3} onPress={() => void perform('end')} />
          <PrimaryButton title="Hủy" tone="ghost" disabled={busy} onPress={() => setEndOpen(false)} />
        </View>
      </KeyboardAvoidingView>
    </Modal>
  </ScrollView>;
}

const styles = StyleSheet.create({
  page: { padding: 18, gap: 12, width: '100%', maxWidth: 700, alignSelf: 'center' },
  title: { fontSize: 21, fontWeight: '800' },
  error: { color: '#B42318' },
  success: { color: '#16804A', fontWeight: '700' },
  backdrop: { flex: 1, padding: 20, justifyContent: 'center', backgroundColor: 'rgba(23,36,59,0.45)' },
  dialog: { backgroundColor: '#FFF', borderRadius: 18, padding: 18, gap: 12, width: '100%', maxWidth: 540, alignSelf: 'center' },
  input: { borderWidth: 1, borderColor: '#D5E0ED', backgroundColor: '#fff', color: '#17243B', borderRadius: 10, padding: 12, minHeight: 76 },
});
