import { useRef, useState } from 'react';
import { useUnsavedChanges } from '@/hooks/useUnsavedChanges';
import { ScrollView } from 'react-native';
import { Text } from '@/components/Themed';
import { Card, PrimaryButton } from '@/components/ui';
import { hub } from '@/components/RoomHub';
import { ReferralInput, ReferralPageControls, referralFeedback, useReferralPage, useReferralTime } from '@/components/ReferralHub';
import { useRental } from '@/context/RentalContext';
import { useBackendFeatures } from '@/components/FeatureAccess';
import { request } from '@/lib/backend';
import { campaignLocalTime, campaignTimestamp } from '@/lib/campaigns';
import { formatVnd } from '@/lib/format';
import { createId } from '@/lib/ids';
import { formatReferralRate, programStatusLabels, referralActionLabels, referralStatusLabels, type Referral, type ReferralEvent, type ReferralProgram } from '@/lib/referrals';

const programsPath = '/v1/landlord/referral-programs';
const referralsPath = '/v1/landlord/referrals';
type ProgramForm = Omit<ReferralProgram, 'id' | 'version' | 'status' | 'reason'> & { id?: string; version?: number };
type PayoutForm = { id: string; amount: string; method: 'cash' | 'bank_transfer'; paidOn: string; reference: string; idempotencyKey: string };
const actions = { submit: 'Gửi kiểm duyệt', pause: 'Tạm dừng', resume: 'Tiếp tục' };

function vietnamToday() {
  return campaignLocalTime(new Date().toISOString()).slice(0, 10);
}

export default function LandlordReferrals() {
  const { currentUser, properties, rooms } = useRental();
  const features = useBackendFeatures();
  const stopNew = features?.referralPrograms === false;
  const enabled = currentUser?.role === 'host';
  const [section, setSection] = useState<'programs' | 'referrals'>('programs');
  const [revision, setRevision] = useState(0);
  const [form, setForm] = useState<ProgramForm>();
  const [payout, setPayout] = useState<PayoutForm>();
  const [history, setHistory] = useState<{ programId: string; page: number; rows?: ReferralEvent[] }>();
  const [busy, setBusy] = useState(false);
  const { confirmDiscard } = useUnsavedChanges(!!(form || payout), busy);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const lock = useRef(false);
  const programs = useReferralPage<ReferralProgram>(programsPath, enabled && section === 'programs', revision);
  const referrals = useReferralPage<Referral>(referralsPath, enabled && section === 'referrals', revision);
  const now = useReferralTime(section === 'programs' ? programs.items.map(item => item.endsAt) : []);
  if (!enabled) return <Text style={hub.page}>Vui lòng đăng nhập bằng tài khoản chủ trọ.</Text>;

  async function mutate(run: () => Promise<unknown>, message: string, after?: () => void) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError(''); setNotice('');
    try {
      await run();
      after?.();
      setNotice(message);
    } catch (cause) {
      setError(referralFeedback(cause, 'Chưa thực hiện được thao tác. Vui lòng thử lại.'));
    } finally { setRevision(value => value + 1); lock.current = false; setBusy(false); }
  }

  function change(input: Partial<ProgramForm>) {
    setForm(previous => previous && { ...previous, ...input });
  }

  function edit(item?: ReferralProgram) {
    setError(''); setNotice('');
    if (item) {
      const { id, version, propertyId, roomId, title, conditions, rateType, rateValue, startsAt, endsAt } = item;
      setForm({ id, version, propertyId, roomId, title, conditions, rateType, rateValue,
        startsAt: campaignLocalTime(startsAt), endsAt: campaignLocalTime(endsAt) });
    } else {
      setForm({ propertyId: properties[0]?.id ?? '', roomId: null, title: '', conditions: '',
        rateType: 'FIXED', rateValue: '', startsAt: campaignLocalTime(new Date().toISOString()), endsAt: '' });
    }
  }

  function save() {
    if (!form) return;
    const { id, version, ...input } = form;
    const startsAt = campaignTimestamp(input.startsAt.trim()), endsAt = campaignTimestamp(input.endsAt.trim());
    const rateValue = input.rateValue.trim().replace(',', '.');
    if (!startsAt || !endsAt || startsAt >= endsAt || !input.propertyId || input.title.trim().length < 3 ||
      input.conditions.trim().length < 3 || !/^\d{1,16}(\.\d{1,2})?$/.test(rateValue) || Number(rateValue) <= 0 ||
      (input.rateType === 'PERCENT' ? Number(rateValue) > 100 : !/^\d+$/.test(rateValue))) {
      setError('Kiểm tra phạm vi áp dụng, tên, điều kiện, mức hoa hồng và thời hạn.');
      return;
    }
    void mutate(() => request(id ? programsPath + '/' + id : programsPath, id ? 'PATCH' : 'POST',
      { ...input, rateValue, startsAt, endsAt, ...(id ? { version } : {}) }),
      'Đã lưu bản nháp. Bạn có thể gửi kiểm duyệt.', () => setForm(undefined));
  }

  async function readHistory(programId: string, page = 1) {
    setHistory({ programId, page }); setError('');
    try {
      const rows = await request<ReferralEvent[]>(programsPath + '/' + programId + '/history?page=' + page + '&limit=10');
      setHistory(current => current?.programId === programId && current.page === page ? { programId, page, rows } : current);
    } catch {
      setHistory(current => current?.programId === programId && current.page === page ? undefined : current);
      setError('Chưa tải được lịch sử. Vui lòng thử lại.');
    }
  }

  function savePayout() {
    if (!payout) return;
    const { id, amount: _amount, ...values } = payout;
    if (!campaignTimestamp(values.paidOn.trim() + ' 00:00') || values.reference.trim().length < 3) {
      setError('Nhập ngày chi hợp lệ và mã đối soát có ít nhất 3 ký tự.');
      return;
    }
    void mutate(() => request(referralsPath + '/' + id + '/payout', 'POST',
      { ...values, paidOn: values.paidOn.trim(), reference: values.reference.trim() }),
      'Đã ghi nhận khoản chi hoa hồng.', () => setPayout(undefined));
  }

  return <ScrollView contentContainerStyle={hub.page} keyboardShouldPersistTaps="handled">
    <Text style={hub.title}>Giới thiệu và hoa hồng</Text>
    <PrimaryButton title="Chương trình giới thiệu" tone={section === 'programs' ? 'primary' : 'ghost'}
      onPress={() => { setSection('programs'); setError(''); }} />
    <PrimaryButton title="Lượt giới thiệu và chi trả" tone={section === 'referrals' ? 'primary' : 'ghost'}
      onPress={() => { setSection('referrals'); setError(''); }} />
    {!!notice && <Text accessibilityLiveRegion="polite">{notice}</Text>}
    {!!error && <Text accessibilityRole="alert">{error}</Text>}
    {section === 'programs' ? <>
      {stopNew && <Text>Máy chủ đang tạm ngừng chương trình mới. Hồ sơ hoa hồng đã ghi nhận vẫn có thể đối soát nếu tính năng đối soát còn bật.</Text>}
      {!form && !stopNew && <PrimaryButton title="Tạo chương trình" disabled={busy || !!programs.error || programs.loading} onPress={() => edit()} />}
      {form && <Card>
        <Text style={hub.section}>{form.id ? 'Sửa chương trình' : 'Chương trình mới'}</Text>
        <Text>Khu trọ áp dụng</Text>
        {properties.map(property => <PrimaryButton key={property.id} title={property.name}
          tone={form.propertyId === property.id ? 'primary' : 'ghost'} disabled={busy}
          onPress={() => change({ propertyId: property.id, roomId: null })} />)}
        <PrimaryButton title="Toàn khu trọ" tone={!form.roomId ? 'primary' : 'ghost'} disabled={busy}
          onPress={() => change({ roomId: null })} />
        {rooms.filter(room => room.propertyId === form.propertyId).map(room => <PrimaryButton key={room.id} title={'Phòng ' + room.code}
          tone={form.roomId === room.id ? 'primary' : 'ghost'} disabled={busy} onPress={() => change({ roomId: room.id })} />)}
        <ReferralInput label="Tên chương trình" value={form.title} onChangeText={title => change({ title })} disabled={busy} />
        <ReferralInput label="Điều kiện tham gia" value={form.conditions} onChangeText={conditions => change({ conditions })} multiline disabled={busy} />
        <PrimaryButton title="Số tiền cố định" tone={form.rateType === 'FIXED' ? 'primary' : 'ghost'} disabled={busy}
          onPress={() => change({ rateType: 'FIXED' })} />
        <PrimaryButton title="Phần trăm tiền thuê kỳ đầu" tone={form.rateType === 'PERCENT' ? 'primary' : 'ghost'} disabled={busy}
          onPress={() => change({ rateType: 'PERCENT' })} />
        <ReferralInput label={form.rateType === 'FIXED' ? 'Mức hoa hồng (đồng)' : 'Mức hoa hồng (%)'}
          value={form.rateValue} onChangeText={rateValue => change({ rateValue })} disabled={busy} />
        <ReferralInput label="Bắt đầu (giờ Việt Nam)" placeholder="YYYY-MM-DD HH:mm"
          value={form.startsAt} onChangeText={startsAt => change({ startsAt })} disabled={busy} />
        <ReferralInput label="Kết thúc (giờ Việt Nam)" placeholder="YYYY-MM-DD HH:mm"
          value={form.endsAt} onChangeText={endsAt => change({ endsAt })} disabled={busy} />
        <PrimaryButton title="Lưu bản nháp" disabled={busy} onPress={save} />
        <PrimaryButton title="Đóng biểu mẫu" tone="ghost" disabled={busy} onPress={() => confirmDiscard(() => setForm(undefined))} />
      </Card>}
      {!programs.loading && programs.items.map(item => {
        const expired = Date.parse(item.endsAt) <= now;
        const action = !expired && ['DRAFT', 'REJECTED'].includes(item.status) ? 'submit'
          : item.status === 'APPROVED' ? 'pause' : !expired && item.status === 'PAUSED' ? 'resume' : null;
        return <Card key={item.id}>
          <Text style={hub.section}>{item.title}</Text>
          <Text>{expired && item.status === 'APPROVED' ? 'Hết hạn' : programStatusLabels[item.status]} · {formatReferralRate(item.rateType, item.rateValue)}</Text>
          <Text>{item.conditions}</Text>
          <Text>Đến {campaignLocalTime(item.endsAt)}</Text>
          {!!item.reason && <Text>Lý do kiểm duyệt · {item.reason}</Text>}
          {item.status !== 'HIDDEN' && !stopNew && <PrimaryButton title="Sửa chương trình" tone="ghost" disabled={busy} onPress={() => edit(item)} />}
          {action && (!stopNew || action === 'pause') && <PrimaryButton title={actions[action]} disabled={busy} onPress={() => void mutate(() =>
            request(programsPath + '/' + item.id + '/' + action, 'POST', { version: item.version }),
            'Đã cập nhật chương trình.', () => setHistory(undefined))} />}
          <PrimaryButton title={history?.programId === item.id ? 'Đóng lịch sử' : 'Lịch sử kiểm duyệt'} tone="ghost"
            onPress={() => history?.programId === item.id ? setHistory(undefined) : void readHistory(item.id)} />
          {history?.programId === item.id && <>
            {!history.rows && <Text>Đang tải lịch sử…</Text>}
            {history.rows?.map(event => <Text key={event.id}>
              {referralActionLabels[event.action.split('.').at(-1) ?? ''] ?? 'Đã ghi nhận thao tác'} · {event.actor.fullName} · {campaignLocalTime(event.createdAt)}
              {event.details.reason ? '\n' + event.details.reason : ''}
            </Text>)}
            {history.page > 1 && <PrimaryButton title="Lịch sử mới hơn" tone="ghost" onPress={() => void readHistory(item.id, history.page - 1)} />}
            {history.rows?.length === 10 && <PrimaryButton title="Lịch sử cũ hơn" tone="ghost" onPress={() => void readHistory(item.id, history.page + 1)} />}
          </>}
        </Card>;
      })}
      <ReferralPageControls state={programs} empty="Bạn chưa có chương trình giới thiệu." />
    </> : <>
      {!referrals.loading && referrals.items.map(item => <Card key={item.id}>
        <Text style={hub.section}>{item.title}</Text>
        {item.referred && <Text>{[item.referred.fullName, item.inquiry?.room.code ? 'Phòng ' + item.inquiry.room.code : undefined,
          item.inquiry?.room.property.name].filter(Boolean).join(' · ')}</Text>}
        <Text>{referralStatusLabels[item.status]}{item.reviewRequired ? ' · Đang đối soát' : ''}</Text>
        {item.rateType && item.rateValue && <Text>Mức đã ghi nhận · {formatReferralRate(item.rateType, item.rateValue)}</Text>}
        {item.rentBasis != null && <Text>Tiền thuê kỳ đầu sau ưu đãi · {formatVnd(Number(item.rentBasis))}</Text>}
        {item.amount !== null && <Text>Hoa hồng · {formatVnd(Number(item.amount))}</Text>}
        {item.payout && <Text>Đã chi {item.payout.paidOn.slice(0, 10)} · {item.payout.reference}</Text>}
        {item.status === 'AWAITING_PAYMENT' && !item.reviewRequired && <PrimaryButton title="Kiểm tra đã thu kỳ đầu" tone="ghost"
          disabled={busy} onPress={() => void mutate(() => request(referralsPath + '/' + item.id + '/verify', 'POST'),
            'Đã kiểm tra chứng từ kỳ đầu.')} />}
        {item.status === 'ELIGIBLE' && !item.reviewRequired && item.amount && payout?.id !== item.id &&
          <PrimaryButton title="Ghi nhận đã chi" disabled={busy} onPress={() =>
            setPayout({ id: item.id, amount: item.amount!, method: 'cash', paidOn: vietnamToday(),
              reference: '', idempotencyKey: createId('referral-payout') })} />}
        {payout?.id === item.id && <Card>
          <Text>Xác nhận đã chi {formatVnd(Number(payout.amount))} cho lượt giới thiệu này.</Text>
          <PrimaryButton title="Tiền mặt" tone={payout.method === 'cash' ? 'primary' : 'ghost'} disabled={busy}
            onPress={() => setPayout({ ...payout, method: 'cash' })} />
          <PrimaryButton title="Chuyển khoản" tone={payout.method === 'bank_transfer' ? 'primary' : 'ghost'} disabled={busy}
            onPress={() => setPayout({ ...payout, method: 'bank_transfer' })} />
          <ReferralInput label="Ngày chi (YYYY-MM-DD)" value={payout.paidOn} onChangeText={paidOn => setPayout({ ...payout, paidOn })} disabled={busy} />
          <ReferralInput label="Mã đối soát hoặc số phiếu chi" value={payout.reference} onChangeText={reference => setPayout({ ...payout, reference })} disabled={busy} />
          <PrimaryButton title="Xác nhận đã chi" disabled={busy} onPress={savePayout} />
          <PrimaryButton title="Hủy thao tác" tone="ghost" disabled={busy} onPress={() => confirmDiscard(() => setPayout(undefined))} />
        </Card>}
      </Card>)}
      <ReferralPageControls state={referrals} empty="Chưa có lượt giới thiệu." />
    </>}
  </ScrollView>;
}
