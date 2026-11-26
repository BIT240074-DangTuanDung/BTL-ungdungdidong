import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ShieldAlert, X } from 'lucide-react';
import { AdminApiError, api, type AccountActionTarget, type AdminUser } from './api';

type Assessment = {
  account: Pick<AdminUser, 'id' | 'fullName' | 'username' | 'role' | 'email'>;
  eligible: boolean;
  blockers: string[];
};

export function AccountDeletionDialog({ target, roleLabel, close, deleted, unavailable, lockAccount }: {
  target: AccountActionTarget;
  roleLabel: string;
  close: () => void;
  deleted: () => void;
  unavailable: () => void;
  lockAccount: () => void;
}) {
  const endpoint = '/admin/users/' + target.id;
  const [assessment, setAssessment] = useState<Assessment>();
  const [refresh, setRefresh] = useState(0);
  const [reason, setReason] = useState('');
  const [confirmation, setConfirmation] = useState(false);
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [missing, setMissing] = useState(false);
  const lock = useRef(false);

  useEffect(() => {
    let live = true;
    void api<Assessment>(endpoint + '/deletion-check')
      .then(result => { if (live) setAssessment(result); })
      .catch((err: unknown) => {
        if (live) {
          setMissing(err instanceof AdminApiError && err.code === 'ACCOUNT_NOT_FOUND');
          setError(err instanceof Error ? err.message : 'Không kiểm tra được tài khoản.');
        }
      })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [endpoint, refresh]);

  function recheck() {
    setAssessment(undefined);
    setError('');
    setLoading(true);
    setRefresh(value => value + 1);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current || !assessment?.eligible || !confirmation || reason.trim().length < 3 || !password) return;
    lock.current = true;
    setSaving(true);
    setError('');
    try {
      const result = await api<{ deleted: boolean }>(endpoint, 'DELETE', { confirmation: 'XÓA', reason: reason.trim(), password });
      if (!result?.deleted) throw new Error('Chưa xác định được kết quả xóa. Hãy kiểm tra lại tài khoản.');
      deleted();
    } catch (err) {
      setError(err instanceof AdminApiError && (err.status === 0 || err.status >= 500)
        ? 'Chưa xác định được kết quả xóa. Hãy kiểm tra lại tài khoản trước khi gửi lại.'
        : err instanceof Error ? err.message : 'Chưa xóa được tài khoản.');
      if (err instanceof AdminApiError && err.code === 'ACCOUNT_NOT_FOUND') setMissing(true);
      if (!(err instanceof AdminApiError) || err.code !== 'REAUTH_REQUIRED') {
        setAssessment(undefined);
        setConfirmation(false);
      }
      setPassword('');
    } finally {
      lock.current = false;
      setSaving(false);
    }
  }

  const account = assessment?.account ?? target;
  return <div className="backdrop">
    <form className="dialog" role="dialog" aria-modal="true" aria-labelledby="delete-user-title" onSubmit={event => void submit(event)}>
      <button type="button" className="dialog-close" aria-label="Đóng" disabled={saving} onClick={close}><X size={18} /></button>
      <span className="dialog-icon"><ShieldAlert size={20} /></span>
      <h2 id="delete-user-title">Xóa vĩnh viễn tài khoản</h2>
      <p>{account.fullName} · {roleLabel}</p>
      <p>{account.email || account.username}</p>
      <p className="dialog-description">Thao tác xóa đã hoàn tất sẽ không thể hoàn tác.</p>
      {loading && <p role="status">Đang kiểm tra dữ liệu liên quan…</p>}
      {assessment?.eligible && <p role="status">Kiểm tra hiện tại cho thấy tài khoản đủ điều kiện xóa.</p>}
      {assessment && !assessment.eligible && <>
        <p>Chưa đủ điều kiện xóa vĩnh viễn.</p>
        <ul>{assessment.blockers.map(blocker => <li key={blocker}>{blocker}</li>)}</ul>
        <p className="dialog-description">{target.disabled ? 'Tài khoản đang bị khóa.' : 'Bạn có thể khóa đăng nhập trong khi đối soát dữ liệu liên quan.'}</p>
      </>}
      {assessment?.eligible && <>
        <label>Lý do xóa<textarea required minLength={3} maxLength={500} rows={3} value={reason} disabled={saving} onChange={event => setReason(event.target.value)} placeholder="Tránh nhập mật khẩu, mã hoặc thông tin cá nhân." /></label>
        <label className="delete-confirmation"><input type="checkbox" required checked={confirmation} disabled={saving}
          onChange={event => setConfirmation(event.target.checked)} /> Tôi đồng ý xóa vĩnh viễn tài khoản này.</label>
        <label>Mật khẩu quản trị<input type="password" autoComplete="current-password" required maxLength={128} value={password} disabled={saving} onChange={event => setPassword(event.target.value)} /></label>
      </>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions">
        {assessment?.eligible && <button className="danger" disabled={saving || reason.trim().length < 3 || !confirmation || !password}>{saving ? 'Đang xóa…' : 'Xóa vĩnh viễn'}</button>}
        {assessment && !assessment.eligible && !target.disabled && <button type="button" className="secondary" onClick={lockAccount}>Khóa tài khoản</button>}
        {!loading && !assessment && (missing
          ? <button type="button" onClick={unavailable}>Cập nhật danh sách</button>
          : <button type="button" disabled={saving} onClick={recheck}>Kiểm tra lại</button>)}
        <button type="button" className="secondary" disabled={saving} onClick={close}>Hủy</button>
      </div>
    </form>
  </div>;
}
