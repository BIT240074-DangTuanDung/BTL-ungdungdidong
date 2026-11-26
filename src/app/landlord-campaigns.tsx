import { useCallback, useEffect, useRef, useState } from 'react';
import { useUnsavedChanges } from '@/hooks/useUnsavedChanges';
import { useRequestReplay } from '@/hooks/useRequestReplay';
import { useFocusEffect } from 'expo-router';
import { ActivityIndicator, Image, ScrollView, StyleSheet, View } from 'react-native';
import { Text, TextInput } from '@/components/Themed';
import { Card, FieldLabel, PrimaryButton } from '@/components/ui';
import { hub } from '@/components/RoomHub';
import { useBackendFeatures } from '@/components/FeatureAccess';
import { actionAlert } from '@/lib/action-feedback';
import { useRental } from '@/context/RentalContext';
import { backendUrl, BackendError, list, request, requestWithReplayKey, roomImageSource, WriteOutcomeUnknownError } from '@/lib/backend';
import { campaignLabels, campaignLocalTime, campaignTimestamp, contactReferralCondition, maxDiscountPeriods, promotionPreview, type Campaign, type CampaignHistoryEntry } from '@/lib/campaigns';
import { formatVnd } from '@/lib/format';
import type { Listing } from '@/lib/marketplace';
import { CampaignDateTime } from '@/components/CampaignDateTime';

const endpoint = '/v1/landlord/campaigns';
type Form = Pick<Campaign, 'propertyId' | 'roomId' | 'kind' | 'title' | 'description' | 'conditions' | 'startsAt' | 'endsAt' | 'discountType'> & {
  discountValue: string;
  discountPeriods: string;
  id?: string;
  version?: number;
};
type CampaignListing = Listing & { expiresAt?: string | null };
const emptyForm = (propertyId: string): Form => ({
  propertyId, roomId: null, kind: 'ADVERTISEMENT', title: '', description: '', conditions: '',
  startsAt: campaignLocalTime(new Date().toISOString()), endsAt: '', discountType: 'PERCENT', discountValue: '', discountPeriods: '1',
});
const editForm = (item: Campaign): Form => ({
  id: item.id, version: item.version, propertyId: item.propertyId, roomId: item.roomId, kind: item.kind,
  title: item.title, description: item.description, conditions: item.conditions,
  startsAt: campaignLocalTime(item.startsAt), endsAt: campaignLocalTime(item.endsAt),
  discountType: item.discountType ?? 'PERCENT', discountValue: item.discountValue ?? '',
  discountPeriods: String(item.discountPeriods ?? 1),
});
const actionTitles = { submit: 'Gửi kiểm duyệt', pause: 'Tạm dừng', resume: 'Tiếp tục' };

function feedback(cause: unknown, fallback: string) {
  return cause instanceof Error && cause.message ? cause.message : fallback;
}

function confirmedRejection(cause: unknown) {
  return cause instanceof BackendError && cause.code !== 'IDEMPOTENCY_CONFLICT' &&
    ([400, 401, 403, 404, 409, 413, 422, 429].includes(cause.status) ||
      cause.code === 'REQUEST_REPLAY_UNAVAILABLE');
}

export default function LandlordCampaigns() {
  const { properties, rooms, currentUser } = useRental();
  const features = useBackendFeatures();
  const singleSave = features?.campaignSaveForReview === true;
  const promotionEngine = features?.promotionEngine === true;
  const replay = useRequestReplay(currentUser?.id, 'campaign.create', features?.requestReplay);
  const [rows, setRows] = useState<Campaign[]>([]);
  const [form, setForm] = useState<Form>();
  const [preview, setPreview] = useState(false);
  const [published, setPublished] = useState<{ owner?: string; rows: CampaignListing[]; unavailable?: boolean }>();
  const [original, setOriginal] = useState<Form>();
  const [history, setHistory] = useState<{ id: string; entries?: CampaignHistoryEntry[]; error?: string }>();
  const [finishedLoad, setFinishedLoad] = useState<string>();
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<keyof Form, string>>>({});
  const [confirmed, setConfirmed] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState<{ form: Form; ids: Set<string> }>();
  const [pendingAction, setPendingAction] = useState<{ id: string; action: keyof typeof actionTitles }>();
  const { confirmDiscard, markSaved, markEdited } = useUnsavedChanges(!!form && JSON.stringify(form) !== JSON.stringify(original), busy);

  function openForm(next: Form) { markEdited(); setOriginal(next); setForm(next); setPreview(false); setPublished(undefined); setFieldErrors({}); }
  const [revision, setRevision] = useState(0);
  const loadKey = JSON.stringify([currentUser?.id, revision]);
  const loading = finishedLoad !== loadKey;
  const lock = useRef(false);
  const editing = !!form;
  const actor = currentUser?.id;
  useEffect(() => {
    if (!backendUrl || !editing) return;
    let active = true;
    void list<CampaignListing>('/v1/landlord/listings?status=PUBLISHED').then(rows => {
      if (active) setPublished({ owner: actor, rows });
    }, () => {
      if (active) setPublished({ owner: actor, rows: [], unavailable: true });
    });
    return () => { active = false; };
  }, [actor, editing]);

  useFocusEffect(useCallback(() => {
    let active = true;
    setFinishedLoad(undefined);
    setUnavailable(false);
    void list<Campaign>(endpoint).then(data => {
      if (active) setRows(data);
    }).catch(cause => {
      if (!active) return;
      setRows([]);
      const disabled = cause instanceof BackendError && cause.status === 404;
      setUnavailable(disabled);
      setError(disabled ? cause.code === 'CAMPAIGNS_UNAVAILABLE'
        ? 'Máy chủ đang tắt quảng cáo và khuyến mãi. Bạn có thể kiểm tra địa chỉ API trong Tài khoản → Thông tin ứng dụng.'
        : 'Máy chủ hiện tại chưa có API quảng cáo. Hãy kiểm tra địa chỉ API trong Tài khoản → Thông tin ứng dụng.' :
        feedback(cause, 'Chưa tải được chương trình. Vui lòng thử lại.'));
    }).finally(() => { if (active) setFinishedLoad(loadKey); });
    return () => { active = false; };
  }, [loadKey]));

  function change<T extends keyof Form>(key: T, value: Form[T]) {
    setForm(current => current ? { ...current, [key]: value } : current);
    setFieldErrors(current => ({ ...current, [key]: undefined }));
  }

  function finishReview(item: Campaign) {
    markSaved();
    setRows(current => [item, ...current.filter(row => row.id !== item.id)]);
    setConfirmed(true);
  }

  async function save() {
    if (!form || lock.current || uncertain) return;
    const { id, version, discountPeriods: periodsText, ...input } = form;
    const startsAt = campaignTimestamp(input.startsAt.trim()), endsAt = campaignTimestamp(input.endsAt.trim());
    const discount = input.discountValue.trim().replace(',', '.').replace(/^0+(?=\d)/, '');
    const discountPeriods = Number(periodsText);
    const validDiscount = input.kind === 'ADVERTISEMENT' || (Number(discount) > 0 &&
      (input.discountType === 'PERCENT' ? /^\d{1,2}(\.\d{1,2})?$/.test(discount) && Number(discount) < 100 : /^\d{1,16}$/.test(discount)));
    const issues: typeof fieldErrors = {};
    if (!input.propertyId) issues.propertyId = 'Chọn khu trọ.';
    if (input.title.trim().length < 3) issues.title = 'Nhập tên ít nhất 3 ký tự.';
    if (input.description.trim().length < 3) issues.description = 'Nhập mô tả ít nhất 3 ký tự.';
    if (!startsAt) issues.startsAt = 'Chọn ngày và giờ bắt đầu.';
    if (!endsAt) issues.endsAt = 'Chọn ngày và giờ kết thúc.';
    else if (startsAt && endsAt <= startsAt) issues.endsAt = 'Thời gian kết thúc phải sau thời gian bắt đầu.';
    else if (Date.parse(endsAt) <= Date.now()) issues.endsAt = 'Chọn thời điểm kết thúc trong tương lai.';
    if (!validDiscount) issues.discountValue = 'Nhập số tiền hoặc tỷ lệ giảm hợp lệ.';
    if (promotionEngine && input.kind === 'PROMOTION' &&
      (!/^\d+$/.test(periodsText) || discountPeriods < 1 || discountPeriods > maxDiscountPeriods)) {
      issues.discountPeriods = `Nhập từ 1 đến ${maxDiscountPeriods} kỳ thuê.`;
    }
    setFieldErrors(issues);
    if (Object.keys(issues).length || !startsAt || !endsAt) {
      setError('Lưu không thành công. Kiểm tra các trường được đánh dấu.');
      return;
    }
    lock.current = true; setBusy(true); setError(''); setNotice('');
    let keyed = false;
    try {
      const payload = {
        ...input, startsAt, endsAt, ...(id ? { version } : {}),
        ...(promotionEngine && input.kind === 'PROMOTION' ? { discountPeriods } : {}),
        roomId: input.kind === 'PROMOTION' ? input.roomId : null,
        discountType: input.kind === 'PROMOTION' ? input.discountType : null,
        discountValue: input.kind === 'PROMOTION' ? discount : null,
      };
      const saved = id ? await request<Campaign>(endpoint + '/' + id + (singleSave ? '/save-for-review' : ''), 'PATCH', payload)
      : await replay.submit<Campaign>(async key => {
        keyed = !!key;
        if (singleSave && !key) throw new Error('Chưa lấy được mã chống gửi trùng. Hãy thử lại.');
        const result = key
          ? await requestWithReplayKey<Campaign>(endpoint + (singleSave ? '/save-for-review/replay' : '/replay'), payload, key)
          : await request<Campaign>(endpoint, 'POST', payload);
        if (!result?.id) throw new WriteOutcomeUnknownError('Máy chủ chưa trả kết quả lưu hợp lệ.');
        return result;
      }, confirmedRejection);
      if (!saved?.id) throw new WriteOutcomeUnknownError('Máy chủ chưa trả kết quả lưu hợp lệ.');
      if (singleSave) {
        if (saved.effectiveStatus !== 'PENDING_REVIEW') {
          setError('Máy chủ đã lưu và chương trình hiện có trạng thái ' + campaignLabels[saved.effectiveStatus] + '.');
          return;
        }
        finishReview(saved);
        return;
      }
      setForm(undefined); setNotice(id ? 'Đã lưu chương trình.' : 'Đã lưu bản nháp. Bạn có thể gửi kiểm duyệt.');
      setRevision(value => value + 1);
    } catch (cause) {
      const unknown = cause instanceof WriteOutcomeUnknownError || (cause instanceof BackendError &&
        (cause.status >= 500 || cause.status < 300) && !confirmedRejection(cause));
      if (!keyed && unknown) setUncertain({
        form: form.kind === 'ADVERTISEMENT' ? { ...form, roomId: null } : form,
        ids: new Set(rows.map(row => row.id)),
      });
      setError(unknown
        ? 'Chưa xác định chương trình đã được lưu hay chưa. Hãy kiểm tra kết quả trước khi gửi lại.'
        : (singleSave ? 'Lưu không thành công. ' : '') + feedback(cause, 'Chưa lưu được chương trình. Vui lòng thử lại.'));
    }
    finally { lock.current = false; setBusy(false); }
  }

  async function checkPending() {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError(''); setNotice('');
    try {
      let found: Campaign | undefined;
      const outcome = await replay.check(singleSave ? async id => { found = await request<Campaign>(endpoint + '/' + id); } : undefined);
      if (!outcome?.completed) {
        setError(outcome?.expired ? 'Mã cũ đã hết hạn. Đối chiếu danh sách chương trình trước khi bỏ mã và tạo mới.'
          : 'Máy chủ chưa ghi nhận kết quả. Bạn có thể gửi lại đúng nội dung bằng mã cũ.');
        return;
      }
      if (found?.effectiveStatus === 'PENDING_REVIEW') {
        finishReview(found);
        return;
      }
      if (form && !form.id) setForm(undefined);
      setNotice('Đã xác minh chương trình được lưu trên máy chủ.');
      setRevision(value => value + 1);
    } catch (cause) { setError(feedback(cause, 'Chưa kiểm tra được kết quả. Vui lòng thử lại.')); }
    finally { lock.current = false; setBusy(false); }
  }

  async function clearExpired() {
    if (lock.current) return;
    lock.current = true; setBusy(true);
    try {
      await replay.clearExpired();
      setError('');
      setNotice('Đã bỏ mã hết hạn. Bạn có thể tạo chương trình mới.');
    } catch { setError('Chưa bỏ được mã. Hãy kiểm tra lại kết quả thao tác.'); }
    finally { lock.current = false; setBusy(false); }
  }

  async function reconcileDraft() {
    if (!uncertain || lock.current) return;
    lock.current = true; setBusy(true);
    try {
      const { form: draft, ids } = uncertain;
      const all = await list<Campaign>(endpoint);
      setRows(all);
      const match = all.find(row => (draft.id ? row.id === draft.id : !ids.has(row.id))
        && row.propertyId === draft.propertyId && row.roomId === draft.roomId && row.kind === draft.kind
        && row.title === draft.title.trim() && row.description === draft.description.trim() && row.conditions === draft.conditions.trim()
        && campaignLocalTime(row.startsAt) === draft.startsAt.trim() && campaignLocalTime(row.endsAt) === draft.endsAt.trim()
        && (draft.kind === 'ADVERTISEMENT'
          || (row.discountType === draft.discountType && Number(row.discountValue) === Number(draft.discountValue.trim().replace(',', '.')) &&
            (row.discountPeriods ?? 1) === Number(draft.discountPeriods))));
      setUncertain(undefined);
      if (match && singleSave && match.effectiveStatus === 'PENDING_REVIEW') {
        finishReview(match);
      } else if (match && !singleSave) {
        setForm(undefined); setError(''); setNotice('Đã kiểm tra trên máy chủ. Chương trình đã được lưu.');
      } else {
        setError('Chưa tìm thấy thay đổi trên máy chủ. Hãy kiểm tra danh sách trước khi lưu lần nữa.');
      }
    } catch { setError('Chưa kiểm tra được kết quả. Hãy kết nối lại rồi thử kiểm tra.'); }
    finally { lock.current = false; setBusy(false); }
  }

  async function transition(item: Campaign, action: keyof typeof actionTitles) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setPendingAction({ id: item.id, action }); setError(''); setNotice('');
    try {
      await request(endpoint + '/' + item.id + '/' + action, 'POST', { version: item.version });
      setNotice(action === 'submit' ? 'Đã gửi chương trình để Admin kiểm duyệt.' : 'Đã cập nhật trạng thái chương trình.');
      setHistory(undefined);
    } catch (cause) { setError(feedback(cause, 'Chưa cập nhật được chương trình. Vui lòng thử lại.')); }
    finally { setRevision(value => value + 1); lock.current = false; setBusy(false); setPendingAction(undefined); }
  }

  async function viewHistory(item: Campaign) {
    setHistory({ id: item.id });
    try {
      const entries = await list<CampaignHistoryEntry>(endpoint + '/' + item.id + '/history');
      setHistory(current => current?.id === item.id ? { id: item.id, entries } : current);
    } catch { setHistory(current => current?.id === item.id ? { id: item.id, error: 'Chưa tải được lịch sử.' } : current); }
  }

  const pendingNotice = replay.pending && <Card>
    <Text>Có yêu cầu tạo chương trình chưa rõ kết quả. Hãy kiểm tra trước khi gửi lại cùng nội dung.</Text>
    <PrimaryButton title="Kiểm tra yêu cầu tạo chương trình" tone="ghost" disabled={busy} onPress={() => void checkPending()} />
    {replay.expired && <PrimaryButton title="Bỏ mã đã hết hạn" tone="ghost" disabled={busy} onPress={() => actionAlert(
      'Bỏ mã thao tác cũ', 'Chỉ tiếp tục sau khi đã đối chiếu danh sách và xác định cần tạo chương trình mới.',
      [{ text: 'Hủy', style: 'cancel' }, { text: 'Đã đối chiếu', onPress: () => void clearExpired() }],
    )} />}
  </Card>;

  if (confirmed) return <ScrollView contentContainerStyle={hub.page}>
    <Card><Text style={hub.title}>Lưu thành công. Vui lòng chờ Admin kiểm duyệt.</Text>
      <PrimaryButton title="Xác nhận" onPress={() => { setConfirmed(false); setForm(undefined); setRevision(value => value + 1); }} />
    </Card>
  </ScrollView>;
  if (form) {
    const formLocked = busy || !!uncertain;
    const publication = published?.owner === actor ? published : undefined;
    const availableRooms = rooms.filter(room => room.propertyId === form.propertyId);
    const eligible = availableRooms.flatMap(room => {
      const listing = publication?.rows.find(row => row.roomId === room.id && row.status === 'PUBLISHED' &&
        (!row.expiresAt || Date.parse(row.expiresAt) > Date.now()));
      return listing && room.status === 'vacant' ? [{ room, listing }] : [];
    });
    const selected = eligible.find(row => row.room.id === form.roomId);
    const previewRoom = form.roomId ? availableRooms.find(room => room.id === form.roomId) : availableRooms[0];
    const periods = Number(form.discountPeriods);
    const quote = previewRoom && Number.isInteger(periods) && periods >= 1 && periods <= maxDiscountPeriods
      ? promotionPreview(form.discountType, form.discountValue.trim().replace(',', '.'),
        selected?.listing.price ?? String(previewRoom.price), periods) : null;
    const textField = (key: 'title' | 'description' | 'conditions' | 'startsAt' | 'endsAt' | 'discountValue' | 'discountPeriods',
      label: string, maxLength: number, multiline = false) => <View>
      <FieldLabel>{label}</FieldLabel>
      <TextInput style={styles.input} accessibilityLabel={label} value={form[key]} editable={!formLocked}
        onChangeText={value => change(key, value)} maxLength={maxLength} multiline={multiline}
        keyboardType={key === 'discountPeriods' ? 'number-pad' : 'default'} />
      {!!fieldErrors[key] && <Text accessibilityRole="alert" style={styles.error}>{fieldErrors[key]}</Text>}
    </View>;
    return <ScrollView contentContainerStyle={hub.page} keyboardShouldPersistTaps="handled">
      <Text style={hub.title}>{form.id ? 'Sửa chương trình' : 'Tạo chương trình'}</Text>
      <FieldLabel>Loại chương trình</FieldLabel>
      <View style={styles.options}>
        <PrimaryButton title="Quảng cáo miễn phí" tone={form.kind === 'ADVERTISEMENT' ? 'primary' : 'ghost'} disabled={formLocked}
          onPress={() => change('kind', 'ADVERTISEMENT')} />
        <PrimaryButton title={promotionEngine ? 'Khuyến mãi tiền thuê' : 'Khuyến mãi kỳ đầu'} tone={form.kind === 'PROMOTION' ? 'primary' : 'ghost'} disabled={formLocked}
          onPress={() => change('kind', 'PROMOTION')} />
      </View>
      <FieldLabel>Khu trọ</FieldLabel>
      {!!fieldErrors.propertyId && <Text accessibilityRole="alert" style={styles.error}>{fieldErrors.propertyId}</Text>}
      <View style={styles.options}>{properties.map(property => <PrimaryButton key={property.id} title={property.name}
        tone={form.propertyId === property.id ? 'primary' : 'ghost'} disabled={formLocked}
        onPress={() => setForm(current => current ? { ...current, propertyId: property.id, roomId: null } : current)} />)}</View>
      {form.kind === 'PROMOTION' && <>
        <FieldLabel>Phạm vi áp dụng</FieldLabel>
        <View style={styles.options}>
          <PrimaryButton title="Các phòng đủ điều kiện trong khu" tone={!form.roomId ? 'primary' : 'ghost'} disabled={formLocked}
            onPress={() => change('roomId', null)} />
          {availableRooms.map(room => {
            const listing = eligible.find(row => row.room.id === room.id)?.listing;
            return <PrimaryButton key={room.id} title={'Phòng ' + room.code + (listing ? ' · ' + listing.title : '')}
              tone={form.roomId === room.id ? 'primary' : 'ghost'} disabled={formLocked} onPress={() => change('roomId', room.id)} />;
          })}
        </View>
        <Text>Ưu đãi sẽ hiển thị khi có phòng trống với tin công khai và giá thuê phù hợp.</Text>
      </>}
      {textField('title', 'Tên chương trình', 200)}
      {textField('description', 'Mô tả chương trình', 2000, true)}
      {textField('conditions', 'Điều kiện áp dụng (không bắt buộc)', 2000, true)}
      {form.kind === 'ADVERTISEMENT' && <PrimaryButton
        title={form.conditions.split(/\r?\n/).includes(contactReferralCondition) ? 'Ngừng nhận thông tin giới thiệu' : 'Nhận thông tin giới thiệu người thuê'}
        tone="ghost" disabled={formLocked} onPress={() => {
          const lines = form.conditions.split(/\r?\n/);
          const enabled = lines.includes(contactReferralCondition);
          const next = (enabled ? lines.filter(line => line !== contactReferralCondition) : [...lines, contactReferralCondition]).join('\n').trim();
          if (next.length > 2000) { actionAlert('Chưa thêm được điều kiện', 'Hãy rút gọn điều kiện chương trình rồi thử lại.'); return; }
          change('conditions', next);
        }} />}
      {singleSave ? <>
        <CampaignDateTime label="Bắt đầu chương trình" value={form.startsAt} error={fieldErrors.startsAt} disabled={formLocked} onChange={value => change('startsAt', value)} />
        <CampaignDateTime label="Kết thúc chương trình" value={form.endsAt} error={fieldErrors.endsAt} disabled={formLocked} onChange={value => change('endsAt', value)} />
      </> : <>{textField('startsAt', 'Bắt đầu', 16)}{textField('endsAt', 'Kết thúc', 16)}</>}
      {form.kind === 'PROMOTION' && <>
        <View style={styles.options}>
          <PrimaryButton title="Phần trăm" tone={form.discountType === 'PERCENT' ? 'primary' : 'ghost'} disabled={formLocked} onPress={() => change('discountType', 'PERCENT')} />
          <PrimaryButton title="Số tiền cố định" tone={form.discountType === 'FIXED' ? 'primary' : 'ghost'} disabled={formLocked} onPress={() => change('discountType', 'FIXED')} />
        </View>
        {textField('discountValue', form.discountType === 'PERCENT' ? 'Phần trăm giảm' : 'Số tiền giảm (đồng)', 16)}
        {promotionEngine ? <>
          {textField('discountPeriods', 'Số kỳ thuê liên tiếp được giảm', 2)}
          <Text style={hub.subtitle}>Thời gian chương trình là thời hạn tiếp nhận ưu đãi. Số kỳ giảm được tính từ tháng bắt đầu thuê đã xác nhận.</Text>
          {quote && <Text accessibilityLiveRegion="polite">Phòng {previewRoom?.code} · Dự kiến còn {formatVnd(quote.rentAfter)} mỗi kỳ · Giảm tổng cộng {formatVnd(quote.savings)} trong {periods} kỳ.</Text>}
          {!quote && previewRoom && !!form.discountValue && <Text style={hub.subtitle}>Chưa tính được giá sau giảm. Kiểm tra mức giảm và số kỳ.</Text>}
        </> : <Text style={hub.subtitle}>Mức giảm chỉ áp dụng cho kỳ tiền thuê đầu tiên. Thời gian chương trình quyết định thời điểm ưu đãi còn mở.</Text>}
      </>}
      {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
      {!!notice && <Text accessibilityLiveRegion="polite">{notice}</Text>}
      <PrimaryButton title={preview ? 'Ẩn bản xem trước' : 'Xem trước quảng cáo'} tone="ghost" disabled={busy || !form.title.trim() || !form.description.trim()}
        onPress={() => setPreview(value => !value)} />
      {preview && <Card>
        <Text accessibilityRole="header" style={hub.section}>Bản xem trước</Text>
        {selected?.listing.images[0] && <Image source={roomImageSource(selected.listing.images[0])} style={styles.previewImage} />}
        <Text>{form.kind === 'ADVERTISEMENT' ? 'Quảng cáo' : `Khuyến mãi ${form.discountPeriods} kỳ thuê`}</Text>
        <Text style={hub.section}>{form.title.trim()}</Text>
        <Text>{form.description.trim()}</Text>
        {!!form.conditions.trim() && <Text>Điều kiện · {form.conditions.trim()}</Text>}
        {!!form.startsAt && !!form.endsAt && <Text>{form.startsAt} – {form.endsAt}</Text>}
        {form.kind === 'PROMOTION' && Number(form.discountValue.replace(',', '.')) > 0 && <Text>Mức giảm · {
          form.discountType === 'PERCENT' ? form.discountValue + '%' : formatVnd(Number(form.discountValue.replace(',', '.')))}</Text>}
      </Card>}
      {!form.id && replay.unavailable && <Text>Chưa đọc được mã lưu trên thiết bị. Hãy kiểm tra trước khi tạo chương trình.</Text>}
      {!form.id && pendingNotice}
      {uncertain
        ? <PrimaryButton title={busy ? 'Đang kiểm tra…' : 'Kiểm tra kết quả lưu'} disabled={busy} onPress={() => void reconcileDraft()} />
        : <PrimaryButton title={busy ? 'Đang lưu…' : singleSave ? 'Lưu thông tin' : !form.id && replay.pending ? 'Lưu lại cùng mã' : 'Lưu bản nháp'} disabled={busy || (!form.id && (replay.unavailable || replay.expired))} onPress={() => void save()} />}
      <PrimaryButton title="Quay lại danh sách" tone="ghost" disabled={busy} onPress={() => confirmDiscard(() => { setForm(undefined); setUncertain(undefined); setError(''); })} />
    </ScrollView>;
  }

  return <ScrollView contentContainerStyle={hub.page}>
    <Text style={hub.title}>Quảng cáo và khuyến mãi</Text>
    {loading && <ActivityIndicator accessibilityLabel="Đang tải chương trình" />}
    {!!notice && <Text accessibilityLiveRegion="polite">{notice}</Text>}
    {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
    {pendingNotice}
    {!!error && <PrimaryButton title="Tải lại" tone="ghost" disabled={busy || loading} onPress={() => { setError(''); setRevision(value => value + 1); }} />}
    {!unavailable && !loading && <PrimaryButton title="Tạo chương trình" disabled={busy || !properties.length}
      onPress={() => { setError(''); setNotice(''); openForm(emptyForm(properties[0]?.id ?? '')); }} />}
    {!loading && !error && !properties.length && <Text>Hãy thêm khu trọ trước khi tạo chương trình.</Text>}
    {!loading && !error && !rows.length && <Text>Chưa có chương trình.</Text>}
    {rows.map(item => {
      const status = item.effectiveStatus;
      const action = status === 'DRAFT' || status === 'REJECTED' ? 'submit' : status === 'APPROVED' ? 'pause' : status === 'PAUSED' ? 'resume' : undefined;
      return <Card key={item.id}>
        <Text style={hub.section}>{item.title}</Text>
        <Text>{item.kind === 'ADVERTISEMENT' ? 'Quảng cáo miễn phí' : `Khuyến mãi ${item.discountPeriods ?? 1} kỳ thuê`} · {campaignLabels[status]}</Text>
        <Text>{campaignLocalTime(item.startsAt)} – {campaignLocalTime(item.endsAt)}</Text>
        <Text>{properties.find(property => property.id === item.propertyId)?.name ?? 'Khu trọ'}
          {item.kind === 'ADVERTISEMENT' ? '' : item.roomId ? ' · Phòng ' + (rooms.find(room => room.id === item.roomId)?.code ?? 'đã chọn') : ' · Các phòng đủ điều kiện'}</Text>
        <Text>{item.description}</Text>
        {item.conditions ? <Text>Điều kiện: {item.conditions}</Text> : null}
        {item.discountValue && <Text>Mức giảm: {item.discountType === 'PERCENT' ? item.discountValue + '%' : formatVnd(Number(item.discountValue))}</Text>}
        {item.decisionReason ? <Text>Lý do kiểm duyệt: {item.decisionReason}</Text> : null}
        {action && <PrimaryButton title={pendingAction?.id === item.id && pendingAction.action === action ? 'Đang xử lý…' : actionTitles[action]}
          disabled={busy || loading} onPress={() => void transition(item, action)} />}
        {status !== 'HIDDEN' && <PrimaryButton title="Sửa chương trình" tone="ghost" disabled={busy || loading}
          onPress={() => { setError(''); setNotice(''); openForm(editForm(item)); }} />}
        <PrimaryButton title={history?.id === item.id ? 'Ẩn lịch sử' : 'Xem lịch sử'} tone="ghost"
          onPress={() => history?.id === item.id ? setHistory(undefined) : void viewHistory(item)} />
        {history?.id === item.id && (history.error
          ? <PrimaryButton title="Thử tải lại lịch sử" tone="ghost" onPress={() => void viewHistory(item)} />
          : history.entries ? history.entries.map(entry => <Text key={entry.id}>
            {campaignLabels[entry.details.status]} · {entry.actor.fullName} · {campaignLocalTime(entry.createdAt)}
            {entry.details.reason ? ' · ' + entry.details.reason : ''}
          </Text>) : <ActivityIndicator accessibilityLabel="Đang tải lịch sử" />)}
      </Card>;
    })}
  </ScrollView>;
}

const styles = StyleSheet.create({
  options: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  input: { borderWidth: 1, borderRadius: 12, padding: 12, color: '#17243B', backgroundColor: '#FFF', borderColor: '#D5E0ED' },
  error: { color: '#B42318' },
  previewImage: { width: '100%', height: 158, borderRadius: 10 },
});
