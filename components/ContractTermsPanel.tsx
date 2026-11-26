import { useCallback, useRef, useState } from 'react';
import { useUnsavedChanges } from '@/hooks/useUnsavedChanges';
import { useFocusEffect } from 'expo-router';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { Text } from '@/components/Themed';
import { Card, PrimaryButton } from '@/components/ui';
import { ContractField, ContractTermsFields, ContractTermsPreview } from '@/components/ContractTermsFields';
import { useBackendFeatures } from '@/components/FeatureAccess';
import { BackendError, request, requestPage } from '@/lib/backend';
import {
  clauseLabels, dateOnly, editableClauseLabels, emptyTerms, validDay, validTerms,
  type ContractBalanceRow, type ContractChange, type ContractChangeKind, type ContractParty, type ContractTermsData,
  type ContractVersion, type EditableClauses, type HandoverKind,
} from '@/lib/contract-terms';
import { formatVnd } from '@/lib/format';
import { createId } from '@/lib/ids';
import type { ContractDetail } from '@/lib/types';

const sections = { versions: 'Điều khoản', changes: 'Đề nghị và gia hạn', handovers: 'Bàn giao', balance: 'Công nợ' };
const parties = { HOST: 'Chủ trọ', TENANT: 'Người thuê' };
const changeKinds = { TERMS: 'Sửa điều khoản phi tài chính', RENEWAL: 'Gia hạn', TERMINATION: 'Chấm dứt theo thỏa thuận' };
const changeStatus = { PENDING: 'Chờ phản hồi', ACCEPTED: 'Đã thỏa thuận · Chờ trả phòng', APPLIED: 'Đã áp dụng',
  REJECTED: 'Đã từ chối', WITHDRAWN: 'Đã rút', CANCELLED: 'Đã đóng khi kết thúc hợp đồng' };
const handoverLabels = { CHECK_IN: 'Nhận phòng', CHECK_OUT: 'Trả phòng' };
const lifecycleLabels = { SCHEDULED: 'Chưa đến ngày bắt đầu', ACTIVE: 'Đang thuê',
  AWAITING_HANDOVER: 'Đến hạn · Chờ bàn giao', ENDED: 'Đã kết thúc' };
const editableFields = Object.keys(editableClauseLabels) as (keyof EditableClauses)[];
const currency = (value: string) => formatVnd(Number(value));
const timestamp = (value: string) => new Date(value).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
const validMeter = (value: string) => /^(0|[1-9]\d{0,10})(\.\d{1,3})?$/.test(value.trim());

type ChangeDraft = { versionId: string; key: string; kind: ContractChangeKind; reason: string; endOn: string; clauses: EditableClauses };
type AssetDraft = { key: string; name: string; quantity: string; condition: string };
type HandoverDraft = { versionId: string; previousId: string | null; key: string; kind: HandoverKind; actualOn: string;
  condition: string; keys: string; electricity: string; water: string; items: AssetDraft[] };

function failureMessage(error: unknown, fallback: string) {
  if (error instanceof BackendError && error.status === 409) return error.message.includes('refresh') ? 'Dữ liệu đã thay đổi. Hãy tải lại.' : error.message;
  if (error instanceof BackendError && error.status === 400) return 'Kiểm tra lại các thông tin đã nhập.';
  if (error instanceof BackendError && error.status === 429) return 'Máy chủ đang giới hạn yêu cầu. Chờ một lúc rồi thử lại.';
  if (error instanceof BackendError && [401, 403, 404].includes(error.status)) return 'Phiên hoặc quyền truy cập đã thay đổi. Hãy tải lại.';
  return fallback;
}

function ReadVersion({ version }: { version: ContractVersion }) {
  const { content } = version;
  return <Card>
    <Text style={styles.heading}>Bản {version.number} · {timestamp(version.publishedAt)}</Text>
    <Text>Chủ trọ · {content.landlord.name} · {content.landlord.address}</Text>
    <Text>Người thuê · {content.tenant.name} · {content.tenant.address}</Text>
    <Text>Phòng {content.room.code} · {content.room.property} · {content.room.address}</Text>
    <Text>Thời hạn · {content.startDate} đến {content.endDate ?? 'Chưa ấn định'}</Text>
    <Text>Tiền thuê · {currency(content.billing.rent)}/tháng</Text>
    <Text>Tiền cọc ghi trên hợp đồng · {currency(content.billing.deposit)}</Text>
    <Text>Đơn giá lúc lập · Điện {currency(content.billing.electricity)}/kWh · Nước {currency(content.billing.water)}/m³</Text>
    {Object.entries(clauseLabels).map(([key, label]) =>
      <Text key={key}>{label} · {content.clauses[key as keyof typeof clauseLabels] || 'Chưa ghi điều khoản riêng'}</Text>)}
    <Text>Tham chiếu văn bản · {content.documentRef}</Text>
    <Text>{version.receipts[0] ? 'Đã nhận · ' + timestamp(version.receipts[0].receivedAt) : 'Chờ người thuê xác nhận đã nhận'}</Text>
  </Card>;
}

function Balance({ path }: { path: string }) {
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const key = path + ':' + page + ':' + revision;
  const [result, setResult] = useState<{ key: string; rows: ContractBalanceRow[]; hasMore: boolean } | { key: string; error: string }>();
  useFocusEffect(useCallback(() => {
    let active = true;
    setResult(undefined);
    void requestPage<ContractBalanceRow>(path + '/settlement?page=' + page + '&limit=20').then(response => {
      if (active) setResult({ key, rows: response.data, hasMore: response.pagination?.hasMore === true });
    }).catch(error => { if (active) setResult({ key, error: failureMessage(error, 'Chưa tải được công nợ.') }); });
    return () => { active = false; };
  }, [key, page, path]));
  if (result?.key !== key) return <ActivityIndicator accessibilityLabel="Đang tải công nợ" />;
  if ('error' in result) return <Card><Text accessibilityRole="alert">{result.error}</Text>
    <PrimaryButton title="Thử tải lại công nợ" tone="ghost" onPress={() => setRevision(value => value + 1)} />
  </Card>;
  return <>
    {!result.rows.length && <Text>Chưa có hóa đơn ở trang này.</Text>}
    {result.rows.map(row => <Card key={row.id}>
      <Text style={styles.heading}>Hóa đơn đã phát hành · Kỳ {row.period}</Text>
      <Text>Hạn thanh toán · {dateOnly(row.dueDate)}</Text>
      <Text>Tổng hóa đơn · {currency(row.amount)}</Text>
      <Text>Đã thu · {currency(row.received)}{row.historicalPaid ? ' · Theo trạng thái hóa đơn cũ' : ''}</Text>
      <Text>Còn phải thanh toán · {currency(row.outstanding)}</Text>
      {row.payments.map(payment => <Text key={payment.id}>{payment.status === 'pending' ? 'Chờ xác nhận' : 'Khoản thu đã xác nhận'}
        {' · '}{currency(payment.amount)}{payment.confirmedAt ? ' · ' + timestamp(payment.confirmedAt) : ''}</Text>)}
    </Card>)}
    <Text>Khoản đang tranh chấp · Chưa có nguồn dữ liệu xác định trên hệ thống.</Text>
    {page > 1 && <PrimaryButton title="Trang trước" tone="ghost" onPress={() => setPage(value => value - 1)} />}
    {result.hasMore && <PrimaryButton title="Trang sau" tone="ghost" onPress={() => setPage(value => value + 1)} />}
  </>;
}

export default function ContractTermsPanel({ contract, party, actorId, onUpdated }: {
  contract: ContractDetail; party: ContractParty; actorId: string; onUpdated: (refreshStore: boolean) => void;
}) {
  const unavailable = useBackendFeatures()?.contractTermsRead === false;
  const path = '/v1/contracts/' + encodeURIComponent(contract.id);
  const [section, setSection] = useState<keyof typeof sections>('versions');
  const [data, setData] = useState<ContractTermsData>();
  const [finishedLoad, setFinishedLoad] = useState<string>();
  const [loadError, setLoadError] = useState('');
  const [revision, setRevision] = useState(0);
  const loadKey = path + ':' + revision;
  const loading = finishedLoad !== loadKey;
  const [selectedId, setSelectedId] = useState<string>();
  const [initial, setInitial] = useState<typeof emptyTerms>();
  const [preview, setPreview] = useState(false);
  const [change, setChange] = useState<ChangeDraft>();
  const [response, setResponse] = useState<{ id: string; note: string; doc: string }>();
  const [handover, setHandover] = useState<HandoverDraft>();
  const [dispute, setDispute] = useState<{ id: string; note: string }>();
  const [message, setMessage] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const savedClauses = data?.versions.find(version => version.id === change?.versionId)?.content.clauses;
  const changedClauses = change?.kind === 'TERMS' && (Object.keys(change.clauses) as (keyof typeof change.clauses)[])
    .some(field => change.clauses[field] !== savedClauses?.[field]);
  const hasDraft = (initial && JSON.stringify(initial) !== JSON.stringify(emptyTerms)) || changedClauses || !!change?.reason || !!change?.endOn ||
    !!response?.note || !!response?.doc || !!handover || !!dispute?.note;
  const { confirmDiscard } = useUnsavedChanges(!!hasDraft, busy);
  const pending = useRef(false);

  useFocusEffect(useCallback(() => {
    if (unavailable) return;
    let active = true;
    setFinishedLoad(undefined); setLoadError('');
    void request<ContractTermsData>(path + '/terms').then(value => {
      if (active) setData(value);
    }).catch(error => {
      if (active) { setData(undefined); setLoadError(failureMessage(error, 'Chưa tải được hồ sơ điều khoản.')); }
    }).finally(() => { if (active) setFinishedLoad(loadKey); });
    return () => { active = false; };
  }, [path, loadKey, unavailable]));

  async function save(suffix: string, body: unknown, success: string, { reset, refresh }: {
    reset?: () => void; refresh?: 'detail' | 'store';
  } = {}) {
    if (pending.current) return;
    pending.current = true; setBusy(true); setMessage(''); setNotice('');
    try {
      await request(path + suffix, 'POST', body);
      reset?.(); setNotice(success); setRevision(value => value + 1);
      if (refresh) onUpdated(refresh === 'store');
    } catch (error) { setMessage(failureMessage(error, 'Chưa lưu được. Vui lòng thử lại.')); }
    finally { pending.current = false; setBusy(false); }
  }

  if (unavailable) return <Card><Text>Máy chủ chưa bật hồ sơ điều khoản và bàn giao. Bạn vẫn xem được nội dung hợp đồng hiện có.</Text></Card>;
  if (!data) return loading ? <ActivityIndicator accessibilityLabel="Đang tải điều khoản" /> :
    <Card><Text accessibilityRole="alert">{loadError}</Text>
      <PrimaryButton title="Thử tải lại điều khoản" tone="ghost" onPress={() => setRevision(value => value + 1)} />
    </Card>;
  const current = data.versions[0];
  const selected = data.versions.find(row => row.id === selectedId) ?? current;
  const canEdit = data.writable && data.lifecycle !== 'ENDED' && !loading;
  const openChange = data.changes.some(row => ['PENDING', 'ACCEPTED'].includes(row.status));

  function beginChange(version: ContractVersion) {
    const { useRules, assetCare, repairs, handover } = version.content.clauses;
    setMessage('');
    setChange({ versionId: version.id, key: createId('contract-change'), kind: 'TERMS', reason: '', endOn: '',
      clauses: { useRules, assetCare, repairs, handover } });
  }

  function decide(row: ContractChange, action: 'APPROVE' | 'REJECT' | 'WITHDRAW') {
    const { doc = '', note = '' } = response?.id === row.id ? response : {};
    if (action !== 'APPROVE' && note.trim().length < 3) { setMessage('Vui lòng ghi lý do.'); return; }
    if (action === 'APPROVE' && row.kind !== 'TERMS' && doc.trim().length < 3) {
      setMessage('Cần tham chiếu văn bản đã ký ngoài ứng dụng.'); return;
    }
    void save('/change-requests/' + row.id + '/decision', { revision: row.revision, action, note: note.trim(),
      ...(doc.trim() ? { documentRef: doc.trim() } : {}) }, 'Đã lưu phản hồi.', {
      reset: () => setResponse(undefined), ...(action === 'APPROVE' && row.kind === 'RENEWAL' ? { refresh: 'store' } : {}),
    });
  }

  return <>
    <Card>
      <Text style={styles.heading}>Hồ sơ hợp đồng</Text>
      {!data.writable && <Text>Chế độ chỉ đọc. Máy chủ đang tạm ngừng cập nhật hồ sơ.</Text>}
      <Text>{lifecycleLabels[data.lifecycle]}{data.endOn ? ' · Ngày kết thúc ' + data.endOn : ''}</Text>
      <View style={styles.toolbar}>{Object.entries(sections).map(([key, title]) =>
        <PrimaryButton key={key} title={title} tone={section === key ? 'primary' : 'ghost'}
          onPress={() => { setSection(key as keyof typeof sections); setMessage(''); setNotice(''); }} />)}</View>
      <PrimaryButton title="Tải lại hồ sơ điều khoản" tone="ghost" disabled={busy || loading} onPress={() => setRevision(value => value + 1)} />
      {!!message && <Text accessibilityRole="alert" style={styles.error}>{message}</Text>}
      {!!notice && <Text accessibilityLiveRegion="polite">{notice}</Text>}
    </Card>
    {section === 'versions' && <>
      {!current && <Card>
        <Text>Chưa có bản điều khoản lưu trong hệ thống.</Text>
        {canEdit && party === 'HOST' && !initial && <PrimaryButton title="Ghi nhận bản điều khoản đầu tiên" onPress={() => setInitial(emptyTerms)} />}
        {initial && <>
          <Text>Ngày phát hành ghi theo thời điểm hiện tại. Hai bên đối chiếu với hợp đồng đã ký.</Text>
          {preview ? <>
            <Text style={styles.heading}>Xem trước bản điều khoản</Text>
            <Text>Phòng {contract.room.code} · {contract.room.property.address} · {contract.tenant.fullName}</Text>
            <Text>{dateOnly(contract.startDate)} đến {contract.endDate ? dateOnly(contract.endDate) : 'Chưa ấn định'}</Text>
            <Text>Tiền thuê {currency(String(contract.monthlyRent))}/tháng · Tiền cọc ghi trên hợp đồng {currency(String(contract.deposit))}</Text>
            <ContractTermsPreview value={initial} />
            <PrimaryButton title="Phát hành bản đầu" disabled={!canEdit || busy} onPress={() =>
              void save('/versions', initial, 'Đã phát hành bản điều khoản.', {
                reset: () => { setInitial(undefined); setPreview(false); }, refresh: 'detail',
              })} />
            <PrimaryButton title="Quay lại chỉnh sửa" tone="ghost" onPress={() => setPreview(false)} />
          </> : <>
            <ContractTermsFields value={initial} onChange={setInitial} editable={canEdit && !busy} />
            <PrimaryButton title="Xem trước bản điều khoản" disabled={!validTerms(initial) || busy} onPress={() => setPreview(true)} />
          </>}
        </>}
      </Card>}
      {!!current && <Card>
        <Text style={styles.heading}>Lịch sử phiên bản · Bản {current.number} đang áp dụng</Text>
        {data.versions.map(row => <PrimaryButton key={row.id} title={'Xem bản ' + row.number}
          tone={selected?.id === row.id ? 'primary' : 'ghost'} onPress={() => setSelectedId(row.id)} />)}
      </Card>}
      {selected && <>
        <ReadVersion version={selected} />
        {party === 'TENANT' && data.writable && !selected.receipts.length && <PrimaryButton
          title={'Xác nhận đã nhận bản ' + selected.number} disabled={busy || loading}
          onPress={() => void save('/versions/' + selected.id + '/receipt', { hash: selected.contentHash }, 'Đã ghi nhận việc nhận bản điều khoản.')} />}
      </>}
    </>}
    {section === 'changes' && <>
      {!current && <Text>Cần phát hành bản điều khoản đầu tiên trước khi gửi đề nghị.</Text>}
      {canEdit && current && !openChange && !change && <PrimaryButton title="Tạo đề nghị" onPress={() => beginChange(current)} />}
      {change && <Card>
        {Object.entries(changeKinds).map(([kind, label]) => <PrimaryButton key={kind} title={label}
          tone={change.kind === kind ? 'primary' : 'ghost'} disabled={busy}
          onPress={() => setChange({ ...change, kind: kind as ContractChangeKind })} />)}
        {change.kind === 'TERMS' ? editableFields.map(field => <ContractField key={field} label={editableClauseLabels[field]}
          value={change.clauses[field]} multiline editable={!busy}
          onChangeText={value => setChange({ ...change, clauses: { ...change.clauses, [field]: value } })} />) :
          <ContractField label="Ngày kết thúc đề nghị (YYYY-MM-DD)" value={change.endOn} maxLength={10} editable={!busy}
            onChangeText={endOn => setChange({ ...change, endOn })} />}
        <ContractField label="Lý do đề nghị" value={change.reason} maxLength={1000} multiline editable={!busy}
          onChangeText={reason => setChange({ ...change, reason })} />
        <PrimaryButton title="Gửi đề nghị để bên kia phản hồi" disabled={!canEdit || busy || change.reason.trim().length < 3 ||
          (change.kind !== 'TERMS' && !validDay(change.endOn))}
          onPress={() => void save('/change-requests', { baseVersionId: change.versionId, requestKey: change.key,
            proposal: { kind: change.kind, reason: change.reason, ...(change.kind === 'TERMS' ? { clauses: change.clauses } : { endOn: change.endOn }) } },
          'Đã gửi đề nghị.', { reset: () => setChange(undefined) })} />
        <PrimaryButton title="Đóng biểu mẫu đề nghị" tone="ghost" onPress={() => confirmDiscard(() => setChange(undefined))} />
      </Card>}
      {data.changes.map(row => {
        const base = data.versions.find(item => item.id === row.baseVersionId);
        const mine = row.proposedBy === party;
        const actionAllowed = canEdit && row.status === 'PENDING' && (!mine || row.proposedById === actorId);
        return <Card key={row.id}>
          <Text style={styles.heading}>{changeKinds[row.kind]} · {changeStatus[row.status]}</Text>
          <Text>{parties[row.proposedBy]} · {timestamp(row.createdAt)} · Căn cứ bản {base?.number ?? '—'}</Text>
          <Text>Lý do · {row.proposal.reason}</Text>
          {!!row.proposal.endOn && <Text>Ngày kết thúc · {base?.content.endDate ?? 'Chưa ấn định'} → {row.proposal.endOn}</Text>}
          {row.proposal.clauses && editableFields.filter(field => row.proposal.clauses?.[field] !== base?.content.clauses[field]).map(field =>
            <Text key={field}>{editableClauseLabels[field]} · {base?.content.clauses[field] || 'Trống'} → {row.proposal.clauses?.[field] || 'Trống'}</Text>)}
          {!!row.documentRef && <Text>Tham chiếu văn bản · {row.documentRef}</Text>}
          {!!row.decisionNote && <Text>Phản hồi · {row.decisionNote}</Text>}
          {actionAllowed && response?.id !== row.id && <PrimaryButton title={mine ? 'Rút đề nghị' : 'Xem và phản hồi'}
            tone="ghost" onPress={() => setResponse({ id: row.id, note: '', doc: '' })} />}
          {actionAllowed && response?.id === row.id && <>
            <ContractField label="Lý do hoặc ghi chú phản hồi" value={response.note} maxLength={1000} multiline
              onChangeText={note => setResponse({ ...response, note })} />
            {!mine && row.kind !== 'TERMS' && <ContractField label="Tham chiếu văn bản đã ký ngoài ứng dụng" maxLength={200}
              value={response.doc} onChangeText={doc => setResponse({ ...response, doc })} />}
            {mine ? <PrimaryButton title="Xác nhận rút đề nghị" disabled={busy} onPress={() => decide(row, 'WITHDRAW')} /> : <>
              <PrimaryButton title="Đồng ý đề nghị" disabled={busy} onPress={() => decide(row, 'APPROVE')} />
              <PrimaryButton title="Từ chối đề nghị" tone="ghost" disabled={busy} onPress={() => decide(row, 'REJECT')} />
            </>}
          </>}
        </Card>;
      })}
    </>}
    {section === 'handovers' && (current ? <>
      {(['CHECK_IN', 'CHECK_OUT'] as const).map(kind => {
        const rows = data.handovers.filter(row => row.kind === kind).sort((a, b) => b.number - a.number);
        const latest = rows[0];
        const complete = latest?.confirmations.filter(row => row.decision === 'CONFIRMED').length === 2;
        const due = kind === 'CHECK_IN' ? dateOnly(contract.startDate) <= data.today : !!data.endOn && data.endOn <= data.today;
        return <View key={kind} style={styles.group}>
          <Text style={styles.heading}>{handoverLabels[kind]}</Text>
          {!rows.length && <Text>Chưa có biên bản {handoverLabels[kind].toLowerCase()}.</Text>}
          {!due && kind === 'CHECK_OUT' && <Text>Biên bản trả phòng được lập từ ngày kết thúc đã thỏa thuận.</Text>}
          {canEdit && due && !complete && !handover && <PrimaryButton title={latest ? 'Lập bản ' + handoverLabels[kind].toLowerCase() + ' mới' :
            'Lập biên bản ' + handoverLabels[kind].toLowerCase()} onPress={() => setHandover({
              versionId: current.id, previousId: latest?.id ?? null, key: createId('contract-handover'), kind,
              actualOn: latest ? dateOnly(latest.actualOn) : data.today, condition: latest?.condition ?? '', keys: latest?.keys ?? '',
              electricity: latest?.electricity ?? '', water: latest?.water ?? '',
              items: latest?.items.map(item => ({ ...item, key: createId('asset'), quantity: String(item.quantity) })) ?? [],
            })} />}
          {handover?.kind === kind && <Card>
            <ContractField label="Ngày bàn giao thực tế (YYYY-MM-DD)" maxLength={10} value={handover.actualOn}
              onChangeText={actualOn => setHandover({ ...handover, actualOn })} />
            <ContractField label="Tình trạng phòng" value={handover.condition} multiline
              onChangeText={condition => setHandover({ ...handover, condition })} />
            <ContractField label="Chìa khóa và thẻ ra vào" value={handover.keys} maxLength={500} onChangeText={keys => setHandover({ ...handover, keys })} />
            <ContractField label="Chỉ số điện (kWh)" value={handover.electricity} maxLength={15} onChangeText={electricity => setHandover({ ...handover, electricity })} />
            <ContractField label="Chỉ số nước (m³)" value={handover.water} maxLength={15} onChangeText={water => setHandover({ ...handover, water })} />
            {handover.items.map(item => <View key={item.key} style={styles.group}>
              {(['name', 'quantity', 'condition'] as const).map(field => <ContractField key={field} label={{
                name: 'Tên tài sản', quantity: 'Số lượng', condition: 'Tình trạng tài sản',
              }[field]} value={item[field]} onChangeText={value => setHandover({ ...handover, items: handover.items.map(row =>
                row.key === item.key ? { ...row, [field]: value } : row) })} />)}
              <PrimaryButton title="Bỏ dòng tài sản" tone="ghost" onPress={() => setHandover({ ...handover,
                items: handover.items.filter(row => row.key !== item.key) })} />
            </View>)}
            <PrimaryButton title="Thêm tài sản" tone="ghost" disabled={handover.items.length >= 40} onPress={() => setHandover({
              ...handover, items: [...handover.items, { key: createId('asset'), name: '', quantity: '1', condition: '' }],
            })} />
            <PrimaryButton title="Gửi biên bản" disabled={busy || !canEdit || !validDay(handover.actualOn) || handover.condition.trim().length < 3 ||
              !handover.keys.trim() || !validMeter(handover.electricity) || !validMeter(handover.water) ||
              handover.items.some(item => !item.name.trim() || !item.condition.trim() || !/^(?:[1-9]\d{0,2}|1000)$/.test(item.quantity.trim()))}
              onPress={() => {
                const { key, items, electricity, water, ...rest } = handover;
                void save('/handovers', { ...rest, requestKey: key, electricity: electricity.trim(), water: water.trim(),
                  items: items.map(({ name, quantity, condition }) => ({ name, quantity: Number(quantity), condition })) },
                'Đã gửi biên bản. Hai bên xác nhận bản này sau khi xem nội dung.', { reset: () => setHandover(undefined) });
              }} />
            <PrimaryButton title="Đóng biểu mẫu bàn giao" tone="ghost" onPress={() => confirmDiscard(() => setHandover(undefined))} />
          </Card>}
          {rows.map(row => {
            const signable = canEdit && latest?.id === row.id && current.id === row.versionId &&
              !row.confirmations.some(item => item.party === party);
            return <Card key={row.id}>
              <Text style={styles.heading}>Biên bản {row.number} · {dateOnly(row.actualOn)}</Text>
              <Text>{row.confirmations.some(item => item.decision === 'DISPUTED') ? 'Có bất đồng · Chờ xử lý' :
                row.confirmations.length === 2 ? 'Hai bên đã xác nhận' : 'Chờ đủ xác nhận'}</Text>
              <Text>Tình trạng · {row.condition}</Text><Text>Chìa khóa · {row.keys}</Text>
              <Text>Điện {row.electricity} kWh · Nước {row.water} m³</Text>
              {row.items.map((item, index) => <Text key={index}>{item.name} × {item.quantity} · {item.condition}</Text>)}
              {row.confirmations.map(item => <Text key={item.party}>{parties[item.party]} · {item.decision === 'CONFIRMED' ? 'Đã xác nhận' : 'Chưa thống nhất'}
                {item.note ? ' · ' + item.note : ''}</Text>)}
              {signable && <>
                <PrimaryButton title="Xác nhận biên bản này" disabled={busy} onPress={() =>
                  void save('/handovers/' + row.id + '/confirmation', { decision: 'CONFIRMED' }, 'Đã ghi nhận xác nhận bàn giao.',
                    row.kind === 'CHECK_OUT' ? { refresh: 'store' } : undefined)} />
                {dispute?.id === row.id ? <>
                  <ContractField label="Nội dung chưa thống nhất" value={dispute.note} maxLength={1000} multiline
                    onChangeText={note => setDispute({ id: row.id, note })} />
                  <PrimaryButton title="Gửi nội dung bất đồng" disabled={busy || dispute.note.trim().length < 3} onPress={() =>
                    void save('/handovers/' + row.id + '/confirmation', { decision: 'DISPUTED', note: dispute.note },
                      'Đã ghi nhận bất đồng.', { reset: () => setDispute(undefined) })} />
                </> : <PrimaryButton title="Báo nội dung chưa thống nhất" tone="ghost" onPress={() => setDispute({ id: row.id, note: '' })} />}
              </>}
            </Card>;
          })}
        </View>;
      })}
    </> : <Text>Cần có phiên bản điều khoản trước khi lập biên bản.</Text>)}
    {section === 'balance' && <Balance key={path + revision} path={path} />}
  </>;
}

const styles = StyleSheet.create({
  toolbar: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  group: { gap: 10 }, heading: { fontSize: 17, fontWeight: '800' }, error: { color: '#B42318' },
});
