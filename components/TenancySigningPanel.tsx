import { useCallback, useState } from 'react';
import { router, useFocusEffect } from 'expo-router';
import { StyleSheet } from 'react-native';
import { Text } from './Themed';
import { Card, PrimaryButton } from './ui';
import { useSaveAction } from '@/hooks/useSaveAction';
import { BackendError, request, WriteOutcomeUnknownError } from '@/lib/backend';
import { formatDate } from '@/lib/format';
import type { ContractActivation } from '@/lib/types';

type Choice = 'SIGNED' | 'NOT_SIGNED';
type Party = { tenancyId: string; name: string; namedInContract: boolean };
type Signing = { id: string; name: string; host: Choice | null; tenant: Choice | null; expectedChoiceId: string | null; requestId: string;
  activation?: ContractActivation; contractId?: string | null; canConfirm?: boolean; canComplete?: boolean; tenantId?: string; roomHasOtherPayer?: boolean };
type View = { roomCode: string; ownerName: string; available: Party[]; signings: Signing[] };
const label = (value: Choice | null) => value === 'SIGNED' ? 'Đã ký' : value === 'NOT_SIGNED' ? 'Chưa ký' : 'Chờ xác nhận';
const state = (record: Signing) => record.host === 'NOT_SIGNED' || record.tenant === 'NOT_SIGNED' ? 'Chưa ký'
  : record.host === 'SIGNED' && record.tenant === 'SIGNED' ? 'Hai bên đã xác nhận ký' : 'Chờ xác nhận';

type PanelProps = { roomId: string; host?: boolean; onActivation?: (contractId: string, activation: ContractActivation) => void };

export function TenancySigningPanel({ roomId, host = false, onActivation }: PanelProps) {
  return <Panel key={roomId + ':' + host} roomId={roomId} host={host} onActivation={onActivation} />;
}

function Panel({ roomId, host, onActivation }: PanelProps) {
  const path = '/v1/tenancy-signing/rooms/' + encodeURIComponent(roomId) + '/signing';
  const [view, setView] = useState<View>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [revision, reload] = useState(0);
  const [loaded, setLoaded] = useState(-1);
  const [uncertain, setUncertain] = useState(false);
  const { saving, save } = useSaveAction(setError);
  const busy = saving || loaded !== revision;

  useFocusEffect(useCallback(() => {
    let active = true;
    void request<View>(path).then(data => {
      if (!active) return;
      setView(data);
      setError('');
      setUncertain(false);
    }).catch(failure => {
      if (!active) return;
      setView(undefined);
      setError(failure instanceof Error ? failure.message : 'Chưa tải được hồ sơ ký.');
    }).finally(() => { if (active) setLoaded(revision); });
    return () => { active = false; };
  }, [path, revision]));

  function write(action: () => Promise<View>, success: string) {
    if (busy || uncertain) return;
    void save(async () => {
      setError('');
      setNotice('');
      try {
        const next = await action();
        setView(next);
        for (const row of next.signings) {
          if (row.contractId && row.activation) onActivation?.(row.contractId, row.activation);
        }
        setNotice(success);
      } catch (failure) {
        if (failure instanceof WriteOutcomeUnknownError || (failure instanceof BackendError && [401,403,404,409].includes(failure.status))) {
          setUncertain(true);
        }
        throw failure;
      }
    });
  }

  async function choose(row: Signing, choice: Choice) {
    return request<View>(path + '/' + row.id + '/choice', 'POST', {
      requestId: row.requestId, expectedChoiceId: row.expectedChoiceId, choice,
    });
  }
  const choiceButtons = (select: (choice: Choice) => Promise<View>) => <>
    <PrimaryButton title="Đã ký" disabled={busy || uncertain} onPress={() => write(() => select('SIGNED'), 'Đã lưu lựa chọn Đã ký.')} />
    <PrimaryButton title="Chưa ký" tone="ghost" disabled={busy || uncertain} onPress={() => write(() => select('NOT_SIGNED'), 'Đã lưu lựa chọn Chưa ký.')} />
    <Text style={styles.hint}>Để ý trước khi chọn.</Text>
  </>;

  return <Card>
    <Text style={styles.title}>Xác nhận ký ngoài ứng dụng</Text>
    {!view && !error && <Text>Đang tải hồ sơ ký…</Text>}
    {!!error && <Text accessibilityRole="alert" style={styles.error}>Chưa thực hiện được. {error}</Text>}
    {(error || uncertain) && <PrimaryButton title="Kiểm tra lại trạng thái" tone="ghost" disabled={busy} onPress={() => reload(value => value + 1)} />}
    {!!notice && <Text accessibilityLiveRegion="polite">{notice}</Text>}
    {view && <>
      <Text>Phòng {view.roomCode} · Chủ trọ {view.ownerName}</Text>
      {!view.signings.length && !view.available.length && <Text>{host ? 'Chưa có người đang ở liên kết tài khoản người thuê.'
        : 'Bạn đang ở phòng này. Chủ trọ chưa xác định bạn là người ký.'}</Text>}
      {host && !!view.available.length && <>
        <Text>Chọn đúng người thực sự ký văn bản.</Text>
        {view.available.map(person => <PrimaryButton key={person.tenancyId}
          title={person.name + (person.namedInContract ? ' · Đứng tên hợp đồng' : ' · Người đang ở')}
          tone="ghost" disabled={busy || uncertain}
          onPress={() => write(() => request(path, 'POST', { tenancyId: person.tenancyId }), 'Đã xác định người ký. Hai bên có thể xác nhận độc lập.')} />)}
      </>}
      {!host && !view.signings.length && view.available.map(person => <Card key={person.tenancyId}>
        <Text>Chủ trọ · Chờ xác nhận</Text><Text>Bạn · Chờ xác nhận</Text>
        {choiceButtons(async choice => {
          const opened = await request<View>(path, 'POST', { tenancyId: person.tenancyId });
          const row = opened.signings[0];
          if (!row || row.expectedChoiceId) {
            setUncertain(true);
            throw new Error('Hồ sơ đã thay đổi. Hãy tải lại trước khi xác nhận.');
          }
          return choose(row, choice);
        })}
      </Card>)}
      {view.signings.map(row => <Card key={row.id}>
        <Text style={styles.title}>{row.name} · {row.activation?.canInvoice ? row.activation.message : state(row)}</Text>
        <Text>Chủ trọ · {label(row.host)}</Text>
        <Text>{host ? 'Người thuê' : 'Bạn'} · {label(row.tenant)}</Text>
        {row.roomHasOtherPayer ? <Text>Người ở cùng. Hóa đơn thuộc người đứng tên thanh toán của phòng.</Text>
          : row.activation && !row.activation.canInvoice ? <Text>{row.activation.message}
            {row.activation.code === 'FUTURE' && row.activation.startDate ? ' · ' + formatDate(row.activation.startDate) : ''}</Text> : null}
        {host && row.canComplete && row.tenantId ? <PrimaryButton title="Chọn người đứng tên và bổ sung hợp đồng"
          onPress={() => router.navigate({ pathname: '/contract/new', params: { roomId, tenantId: row.tenantId!, fromSigning: '1' } })} /> : null}
        {row.canConfirm !== false && !row.roomHasOtherPayer ? choiceButtons(choice => choose(row, choice)) : null}
      </Card>)}
    </>}
  </Card>;
}

const styles = StyleSheet.create({
  title: { fontWeight: '700' }, hint: { color: '#637083', fontSize: 12 }, error: { color: '#A52626' },
});
