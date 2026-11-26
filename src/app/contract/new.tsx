import { actionAlert } from '@/lib/action-feedback';
import { useEffect, useRef, useState } from 'react';
import { ScrollView,
  StyleSheet,
  View,
  } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { Text,
  TextInput,
} from '@/components/Themed';
import { Card, FieldLabel, PrimaryButton } from '@/components/ui';
import { ContractTermsFields, ContractTermsPreview } from '@/components/ContractTermsFields';
import { useRental } from '@/context/RentalContext';
import { BackendError, backendUrl, request } from '@/lib/backend';
import { emptyTerms, validDay, validTerms } from '@/lib/contract-terms';
import { formatVnd } from '@/lib/format';
import { backOrReplace } from '@/lib/navigation';
import { useUnsavedChanges } from '@/hooks/useUnsavedChanges';

const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
export default function NewContractScreen() {
  const params = useLocalSearchParams<{ roomId?: string; tenantId?: string; inquiryId?: string; fromSigning?: string }>();
  const fromSigning = params.fromSigning === '1';
  const store = useRental();
  const room = store.rooms.find(item => item.id === params.roomId);
  const inquiry = store.inquiries.find(item => item.id === params.inquiryId && item.status === 'accepted' && item.roomId === params.roomId && item.user?.tenantId === params.tenantId);
  const tenant = params.inquiryId
    ? (inquiry?.user?.tenantId ? { id: inquiry.user.tenantId, fullName: inquiry.name } : undefined)
    : store.tenants.find(item => item.id === params.tenantId);
  const property = store.properties.find(item => item.id === room?.propertyId);
  const [startDate, setStartDate] = useState(fromSigning ? '' : today());
  const [endDate, setEndDate] = useState('');
  const [rent, setRent] = useState(!fromSigning && room ? String(room.price) : '');
  const promotion = inquiry?.promotion;
  const monthlyRent = promotion?.originalRent ?? rent;
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const [error, setError] = useState('');
  const [draft, setDraft] = useState(emptyTerms);
  const [preview, setPreview] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const snapshot = JSON.stringify([startDate, endDate, rent, draft]);
  const [initial] = useState(snapshot);
  const { markSaved } = useUnsavedChanges(snapshot !== initial, busy);
  const capabilityKey = [store.currentUser?.id, params.roomId, params.tenantId, attempt].join(':');
  const [capabilityResult, setCapabilityResult] = useState<{ key: string; value: boolean | 'error' }>();
  const capabilities = !backendUrl || fromSigning ? false : capabilityResult?.key === capabilityKey ? capabilityResult.value : 'loading';
  const canSubmit = !!room && !!tenant && typeof capabilities === 'boolean' && validDay(startDate)
    && (!endDate || (validDay(endDate) && endDate > startDate))
    && Number.isFinite(Number(monthlyRent)) && Number(monthlyRent) > 0 && (!capabilities || validTerms(draft));

  useEffect(() => {
    if (!backendUrl || fromSigning || store.userRole !== 'host' || !params.roomId || !params.tenantId) return;
    let active = true;
    void request<{ canPublish: boolean }>('/v1/contracts/terms-capabilities').then(result => {
      if (active) setCapabilityResult({ key: capabilityKey, value: result.canPublish });
    }).catch(failure => {
      if (active) setCapabilityResult({ key: capabilityKey,
        value: failure instanceof BackendError && failure.status === 404 ? false : 'error' });
    });
    return () => { active = false; };
  }, [capabilityKey, fromSigning, params.roomId, params.tenantId, store.userRole]);

  async function submit() {
    if (saving.current) return;
    if (!canSubmit || !room || !tenant || (capabilities === true && !preview)) return;
    saving.current = true;
    setBusy(true); setError('');
    try {
      await store.createContract({ roomId: room.id, tenantId: tenant.id, inquiryId: params.inquiryId, startDate,
        ...(endDate ? { endDate } : {}), monthlyRent: promotion ? promotion.originalRent : Number(monthlyRent), deposit: 0,
        ...(capabilities === true ? { terms: draft } : {}) });
      actionAlert('Đã lưu hồ sơ thuê', 'Xem trạng thái hiệu lực trong màn Hợp đồng.');
      markSaved();
      backOrReplace('/contracts');
    } catch (e) {
      setError(e instanceof BackendError && [400, 404, 409].includes(e.status) ? e.message :
        e instanceof BackendError && e.status === 401 ? 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.' :
          'Chưa tạo được hợp đồng. Kiểm tra thông tin và kết nối rồi thử lại.');
    }
    finally { saving.current = false; setBusy(false); }
  }

  return <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
    <Text style={styles.title}>{fromSigning ? 'Bổ sung hồ sơ thuê' : 'Lập hợp đồng'}</Text>
    {!room || !tenant || store.userRole !== 'host' ? <Card><Text>Hãy mở lại từ yêu cầu thuê đã chấp nhận hoặc mã mời đã duyệt của đúng phòng và người thuê.</Text></Card> : <>
      <Card><Text style={styles.name}>Phòng {room.code} · {property?.name ?? 'Nhà trọ'}</Text><Text>{fromSigning ? 'Người đứng tên thanh toán' : 'Người thuê'}: {tenant.fullName}</Text><Text>Giá phòng hiện tại: {formatVnd(room.price)}/tháng</Text>
        {fromSigning && <Text>Nhập đúng ngày bắt đầu và tiền thuê hai bên đã thỏa thuận. Xác nhận ký đã lưu sẽ được sử dụng cho người đứng tên bạn chọn.</Text>}
      </Card>
      <FieldLabel>Ngày bắt đầu (YYYY-MM-DD)</FieldLabel><TextInput accessibilityLabel="Ngày bắt đầu" value={startDate} onChangeText={setStartDate} editable={!busy && !preview} placeholder="YYYY-MM-DD" style={styles.input}/>
      <FieldLabel>Ngày kết thúc (không bắt buộc)</FieldLabel><TextInput accessibilityLabel="Ngày kết thúc" value={endDate} onChangeText={setEndDate} editable={!busy && !preview} placeholder="YYYY-MM-DD" style={styles.input}/>
      <FieldLabel>Tiền thuê mỗi tháng (đồng)</FieldLabel>
      <TextInput accessibilityLabel="Tiền thuê mỗi tháng" value={monthlyRent} onChangeText={setRent} editable={!promotion && !busy && !preview} keyboardType="numeric" placeholder="5000000" style={styles.input}/>
      {promotion && <Card>
        <Text>{promotion.title} · Giảm {formatVnd(Number(promotion.discountAmount))} mỗi kỳ trong {promotion.discountPeriods ?? 1} kỳ đầu</Text>
        <Text>Tiền thuê mỗi kỳ được giảm {formatVnd(Number(promotion.originalRent) - Number(promotion.discountAmount))}</Text>
        {!!promotion.conditionsSnapshot && <Text>{promotion.conditionsSnapshot}</Text>}
      </Card>}
      {capabilities === 'loading' && <Text>Đang tải tùy chọn hợp đồng…</Text>}
      {capabilities === 'error' && <Card><Text accessibilityRole="alert">Chưa tải được tùy chọn hợp đồng.</Text>
        <PrimaryButton title="Thử lại" tone="ghost" onPress={() => setAttempt(value => value + 1)} /></Card>}
      {capabilities === true && <Card>
        <Text style={styles.name}>{preview ? 'Xem trước điều khoản' : 'Điều khoản hợp đồng'}</Text>
        {preview ? <>
          <Text>Chủ trọ · {store.currentUser?.fullName}</Text><Text>Người thuê · {tenant.fullName}</Text>
          <Text>Phòng {room.code} · {property?.address}</Text>
          <Text>Thời hạn · {startDate} đến {endDate || 'chưa ấn định'}</Text>
          <Text>Tiền thuê · {formatVnd(Number(monthlyRent))}/tháng</Text>
          <Text>Cọc ghi trên hợp đồng · {formatVnd(0)}</Text>
          <Text>Điện · {formatVnd(room.electricityRate)} · Nước · {formatVnd(room.waterRate)}</Text>
          <ContractTermsPreview value={draft} />
          <PrimaryButton title="Quay lại chỉnh sửa" tone="ghost" disabled={busy} onPress={() => setPreview(false)} />
        </> : <ContractTermsFields value={draft} onChange={setDraft} editable={!busy} />}
      </Card>}
      <View style={{ gap: 10 }}>
        {capabilities === true && !preview ? <PrimaryButton title="Xem trước khi phát hành" disabled={!canSubmit} onPress={() => setPreview(true)} /> :
          <PrimaryButton title={busy ? 'Đang lưu…' : capabilities ? 'Phát hành và tạo hợp đồng' : 'Tạo hợp đồng'} disabled={busy || !canSubmit} onPress={() => void submit()} />}
        <PrimaryButton title="Quay lại" tone="ghost" disabled={busy} onPress={() => backOrReplace('/contracts')}/>
      </View>
      {error ? <Text accessibilityRole="alert" style={{ color: '#B42318' }}>{error}</Text> : null}
    </>}
  </ScrollView>;
}
const styles = StyleSheet.create({ page: { padding: 20, gap: 12, width: '100%', maxWidth: 600, alignSelf: 'center' }, title: { fontSize: 24, fontWeight: '800', marginBottom: 8 }, name: { fontSize: 18, fontWeight: '700' }, input: { borderWidth: 1, borderColor: '#D5E0ED', borderRadius: 12, backgroundColor: '#fff', color: '#17243B', padding: 13, marginBottom: 6 } });
