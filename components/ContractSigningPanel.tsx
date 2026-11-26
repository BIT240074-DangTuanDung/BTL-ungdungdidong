import { useCallback, useState } from 'react';
import { router, useFocusEffect } from 'expo-router';
import { StyleSheet } from 'react-native';
import { Text } from '@/components/Themed';
import { Card, PrimaryButton } from '@/components/ui';
import { useBackendFeatures } from '@/components/FeatureAccess';
import { useSaveAction } from '@/hooks/useSaveAction';
import { BackendError, request } from '@/lib/backend';

type State = 'UNRECORDED' | 'HOST_NOT_SIGNED' | 'AWAITING_TENANT' | 'CONFIRMED' | 'DISPUTED' | 'CHANGED' | 'ENDED';
type RecordView = {
  id: string; revision: number; declarationHash: string; signedOn: string;
  reference: string | null; note: string; supersedeReason: string | null;
  decision: 'CONFIRMED' | 'DISPUTED' | null; reason: string | null;
};
type SigningView = {
  state: State; current: RecordView | null; history: RecordView[]; hasMore: boolean;
  canRecord: boolean; canRespond: boolean; expectedVersionId: string | null; requestKey: string | null;
  expectedRevision?: number; expectedDeclineId?: string | null; unavailableReason?: string | null; landlordName?: string;
};
const tenantStatus: Record<State, string> = {
  UNRECORDED: 'Chưa có yêu cầu', HOST_NOT_SIGNED: 'Chưa có yêu cầu', AWAITING_TENANT: 'Chờ xác nhận',
  CONFIRMED: 'Đã ký', DISPUTED: 'Chưa ký hoặc thông tin chưa khớp', CHANGED: 'Chờ yêu cầu mới', ENDED: 'Hợp đồng đã kết thúc',
};
const signingPath = (id: string) => '/v1/contracts/' + encodeURIComponent(id) + '/signing-records';
const displayDay = (date: string) => date.split('-').reverse().join('/');

export function ContractSigningLink(props: { contractId: string; actorId?: string; tenant?: boolean; interactive?: boolean }) {
  if (props.interactive) return <ContractSigningPanel id={props.contractId} host={!props.tenant} />;
  return <SigningShortcut {...props} />;
}

function SigningShortcut({ contractId, actorId, tenant = false }: { contractId: string; actorId?: string; tenant?: boolean }) {
  const features = useBackendFeatures();
  const [status, setStatus] = useState<{ key: string; view: SigningView }>();
  const enabled = features?.contractSigning === true && !features.tenancySigning && !!actorId;
  const key = actorId + ':' + contractId;
  useFocusEffect(useCallback(() => {
    if (!enabled) return;
    let active = true;
    void request<SigningView>(signingPath(contractId) + '?limit=1').then(view => {
      if (active) setStatus({ key, view });
    }).catch(() => { if (active) setStatus(undefined); });
    return () => { active = false; };
  }, [contractId, enabled, key]));
  if (!actorId) return null;
  const view = status?.key === key ? status.view : undefined;
  const openSigning = (signing = 'view') => router.navigate({ pathname: '/contract/[id]', params: { id: contractId, signing } });
  if (features?.tenancySigning) return <PrimaryButton title="Xem lịch sử xác nhận theo hợp đồng" tone="ghost" onPress={() => openSigning()} />;
  return <>
    {view && <Text>{tenantStatus[view.state]}</Text>}
    <PrimaryButton title={tenant && view?.canRespond ? 'Xác nhận đã ký hợp đồng' : 'Xem trạng thái ký'} tone="ghost" onPress={() => openSigning()} />
    {tenant && view?.canRespond && <PrimaryButton title="Chưa ký / Thông tin không chính xác" tone="ghost" onPress={() => openSigning('dispute')} />}
  </>;
}

export default function ContractSigningPanel({ id, host = false }: { id: string; host?: boolean }) {
  const features = useBackendFeatures();
  if (features && !features.contractSigning) return <Text>Máy chủ này chưa bật xác nhận ký hợp đồng.</Text>;
  return <SigningPanel id={id} host={host} historyOnly={features?.tenancySigning === true} />;
}

function SigningPanel({ id, host, historyOnly }: { id: string; host: boolean; historyOnly: boolean }) {
  const path = signingPath(id);
  const [view, setView] = useState<SigningView>();
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [finishedAttempt, setFinishedAttempt] = useState<number>();
  const [historyPage, setHistoryPage] = useState(1);
  const { saving, save } = useSaveAction(setError);
  const busy = saving || finishedAttempt !== attempt;

  useFocusEffect(useCallback(() => {
    let active = true;
    setFinishedAttempt(undefined);
    void request<SigningView>(path).then(data => {
      if (active) { setView(data); setHistoryPage(1); setError(''); }
    }).catch(failure => {
      if (!active) return;
      setView(undefined);
      setError(failure instanceof BackendError ? failure.message : 'Chưa tải được trạng thái ký. Hãy thử lại.');
    }).finally(() => { if (active) setFinishedAttempt(attempt); });
    return () => { active = false; };
  }, [attempt, path]));

  function run(action: () => Promise<unknown>, message: string) {
    void save(async () => {
      setError('');
      setNotice('');
      await action();
      setNotice(message);
      setAttempt(value => value + 1);
    });
  }

  function record(choice: 'SIGNED' | 'NOT_SIGNED') {
    if (busy || !view?.canRecord || !view.requestKey) return;
    run(() => request(path, 'POST', {
      choice, requestKey: view.requestKey, expectedRevision: view.expectedRevision ?? view.current?.revision ?? 0,
      expectedVersionId: view.expectedVersionId, expectedDeclineId: view.expectedDeclineId ?? null,
    }), choice === 'SIGNED' ? 'Đã ghi nhận và gửi yêu cầu xác nhận cho người thuê.' : 'Đã ghi nhận chủ trọ chưa ký.');
  }

  function respond(decision: 'CONFIRMED' | 'DISPUTED') {
    if (busy || !view?.canRespond || !view.current) return;
    const row = view.current;
    run(() => request(path + '/' + row.id + '/response', 'POST', {
      decision, declarationHash: row.declarationHash, ...(decision === 'CONFIRMED' ? { reason: null } : {}),
    }), decision === 'CONFIRMED' ? 'Đã lưu xác nhận việc ký ngoài ứng dụng.' : 'Đã gửi phản hồi chưa ký cho chủ trọ.');
  }

  const hostStatus = !view?.current || view.state === 'HOST_NOT_SIGNED' ? 'Chưa ký' :
    view.state === 'CHANGED' ? 'Cần xác nhận lại' : 'Đã ghi nhận ký';
  return <Card>
    <Text style={styles.title}>{historyOnly ? 'Lịch sử xác nhận theo hợp đồng' : 'Xác nhận ký ngoài ứng dụng'}</Text>
    {!view && !error && <Text>Đang tải trạng thái ký…</Text>}
    {!!error && <><Text accessibilityRole="alert">{error}</Text>
      <PrimaryButton title="Tải lại hồ sơ ký" tone="ghost" disabled={saving} onPress={() => setAttempt(value => value + 1)} /></>}
    {!!notice && <Text accessibilityLiveRegion="polite">{notice}</Text>}
    {view && <>
      {!host && !!view.landlordName && <Text>Chủ trọ · {view.landlordName}</Text>}
      <Text>Chủ trọ · {hostStatus}</Text>
      <Text>Người thuê · {tenantStatus[view.state]}</Text>
      {view.state === 'CONFIRMED' && <Text>Đã ký – Có hiệu lực</Text>}
      {view.state === 'AWAITING_TENANT' && <Text>Chờ bên còn lại xác nhận</Text>}
      {!historyOnly && !!view.unavailableReason && <Text>{view.unavailableReason}</Text>}
      {view.current && <SigningRecord row={view.current} />}
      {!historyOnly && host && view.canRecord && <>
        <PrimaryButton title="Đã ký" disabled={busy} onPress={() => record('SIGNED')} />
        <PrimaryButton title="Chưa ký" tone="ghost" disabled={busy} onPress={() => record('NOT_SIGNED')} />
        <Text style={styles.hint}>Để ý trước khi chọn.</Text>
      </>}
      {!historyOnly && !host && view.canRespond && <>
        <PrimaryButton title="Đã ký" disabled={busy} onPress={() => respond('CONFIRMED')} />
        <PrimaryButton title="Chưa ký" tone="ghost" disabled={busy} onPress={() => respond('DISPUTED')} />
        <Text style={styles.hint}>Để ý trước khi chọn.</Text>
      </>}
      {view.history.filter(row => row.id !== view.current?.id).map(row => <SigningRecord key={row.id} row={row} />)}
      {view.hasMore && <PrimaryButton title="Xem thêm lịch sử ký" tone="ghost" disabled={busy} onPress={() => void save(async () => {
        const result = await request<SigningView>(path + '?page=' + (historyPage + 1));
        if (view.current?.id !== result.current?.id || view.state !== result.state) { setAttempt(value => value + 1); return; }
        setView({ ...view, history: [...view.history, ...result.history], hasMore: result.hasMore });
        setHistoryPage(page => page + 1);
      })} />}
    </>}
  </Card>;
}

function SigningRecord({ row }: { row: RecordView }) {
  return <Card>
    <Text style={styles.title}>Lần ghi nhận {row.revision} · {tenantStatus[row.decision ?? 'AWAITING_TENANT']}</Text>
    <Text>Ngày ghi nhận ký {displayDay(row.signedOn)}</Text>
    {!!row.reference && !row.reference.startsWith('NV01:') && <Text>Mã tham chiếu · {row.reference}</Text>}
    {!!row.note && <Text>Ghi chú · {row.note}</Text>}
    {!!row.supersedeReason && <Text>Lý do thay thế · {row.supersedeReason}</Text>}
    {!!row.reason && <Text>Phản hồi người thuê · {row.reason}</Text>}
  </Card>;
}

const styles = StyleSheet.create({ title: { fontWeight: '700', fontSize: 17 }, hint: { color: '#637083', fontSize: 12 } });

