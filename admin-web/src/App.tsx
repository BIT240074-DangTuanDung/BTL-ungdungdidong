import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Activity, AlertTriangle, ArrowDownRight, ArrowUpRight, BadgeCheck, Building2,
  ChartNoAxesCombined, Check, ChevronLeft, ChevronRight,
  Clock3, Home, LayoutDashboard, LogOut, RefreshCw, Search, ShieldAlert,
  Users, X,
} from 'lucide-react';
import { AdminApiError, api, apiPage, apiUrl, clearSession, currentToken, endSession, setSession, type AccountActionTarget, type AdminUser, type Page, type Session } from './api';
import { displayText } from '../../lib/presentation';
import type { BackendFeatures } from '../../lib/features';
import { AccountDeletionDialog } from './AccountDeletionDialog';
import './style.css';

type Section = 'dashboard' | 'users' | 'tenants' | 'landlords' | 'listings' | 'campaigns' | 'referral-programs' | 'referrals' | 'rooms' | 'reports' | 'statistics' | 'audit';
type Row = Record<string, unknown>;
type Summary = Record<string, number | { month: string; paidInvoices: number; amount: string }[]>;
type ActionDialog = { title: string; path: string; method: 'PATCH' | 'POST'; body: Row; reasonKey?: string; reasonRequired?: boolean };
type ListingConflict = { message: string; status?: string };
type ListingDecision = {
  id: string;
  status: string;
  reason: string;
  createdAt: string;
  actor: { fullName: string; username?: string };
  action?: string;
};
type CampaignEvent = {
  id: string; action: string; details: { status: string; reason: string }; createdAt: string;
  actor: { fullName: string };
};

const sections: Record<Section, { title: string; endpoint: string; icon: typeof LayoutDashboard }> = {
  dashboard: { title: 'Tổng quan hệ thống', endpoint: '/v1/admin/dashboard', icon: LayoutDashboard },
  users: { title: 'Quản lý người dùng', endpoint: '/admin/users', icon: Users },
  tenants: { title: 'Hồ sơ người thuê', endpoint: '/admin/tenants', icon: Users },
  landlords: { title: 'Quản lý chủ trọ', endpoint: '/v1/admin/landlords', icon: Building2 },
  listings: { title: 'Kiểm duyệt tin đăng', endpoint: '/v1/admin/listings', icon: BadgeCheck },
  campaigns: { title: 'Kiểm duyệt quảng cáo và khuyến mãi', endpoint: '/v1/admin/campaigns', icon: BadgeCheck },
  'referral-programs': { title: 'Duyệt chương trình giới thiệu', endpoint: '/v1/admin/referral-programs', icon: BadgeCheck },
  referrals: { title: 'Đối soát hoa hồng', endpoint: '/v1/admin/referrals', icon: Activity },
  rooms: { title: 'Quản lý phòng trọ', endpoint: '/admin/rooms', icon: Home },
  reports: { title: 'Báo cáo vi phạm', endpoint: '/admin/reports', icon: ShieldAlert },
  statistics: { title: 'Thống kê hệ thống', endpoint: '/v1/admin/statistics/overview', icon: ChartNoAxesCombined },
  audit: { title: 'Nhật ký hoạt động Admin', endpoint: '/v1/admin/audit-logs', icon: Activity },
};
const menuGroups: { title: string; items: Section[] }[] = [
  { title: 'Tổng quan', items: ['dashboard'] },
  { title: 'Tài khoản và phòng', items: ['users', 'tenants', 'landlords', 'rooms'] },
  { title: 'Kiểm duyệt', items: ['listings', 'campaigns', 'reports', 'referral-programs', 'referrals'] },
  { title: 'Thống kê và nhật ký', items: ['statistics', 'audit'] },
];

const roleNames: Record<string, string> = { admin: 'Quản trị viên', host: 'Chủ trọ', tenant: 'Người thuê', viewer: 'Người xem' };
const statusNames: Record<string, string> = {
  active: 'Hoạt động', disabled: 'Đã khóa',
  pending: 'Chờ xử lý', approved: 'Đã duyệt', rejected: 'Từ chối', investigating: 'Đang xử lý', resolved: 'Đã giải quyết', dismissed: 'Đã bỏ qua',
  PENDING: 'Chờ phê duyệt', APPROVED: 'Đang hoạt động', REJECTED: 'Đã từ chối', SUSPENDED: 'Đang đình chỉ', DRAFT: 'Bản nháp', PENDING_REVIEW: 'Chờ kiểm duyệt', PUBLISHED: 'Đang hiển thị', HIDDEN: 'Đã ẩn', EXPIRED: 'Hết hạn',
  vacant: 'Phòng trống', occupied: 'Đang thuê', reserved: 'Đã giữ chỗ', maintenance: 'Đang bảo trì',
  PAUSED: 'Tạm dừng', AWAITING_CONTRACT: 'Chờ hợp đồng', AWAITING_PAYMENT: 'Chờ thu đủ kỳ đầu',
  ELIGIBLE: 'Đủ điều kiện', PAID: 'Đã chi', CANCELLED: 'Đã hủy',
};
const referralActions: Record<string, string> = {
  'referral.program.created': 'Đã tạo', 'referral.program.edited': 'Đã sửa',
  'referral.program.submit': 'Đã gửi kiểm duyệt', 'referral.program.approved': 'Đã duyệt',
  'referral.program.rejected': 'Đã từ chối', 'referral.program.hidden': 'Đã ẩn',
  'referral.program.pause': 'Đã tạm dừng', 'referral.program.resume': 'Đã tiếp tục',
  'referral.recorded': 'Đã ghi nhận', 'referral.committed': 'Đã chốt theo hợp đồng',
  'referral.eligible': 'Đủ điều kiện chi', 'referral.paid': 'Đã chi', 'referral.cancelled': 'Đã hủy',
  'referral.review.hold': 'Đưa vào đối soát', 'referral.review.clear': 'Hoàn tất đối soát',
  'referral.review.cancel': 'Hủy hoa hồng',
};
const auditActions: Record<string, string> = {
  ...referralActions,
  'user.disabled': 'Đã khóa tài khoản', 'user.enabled': 'Đã mở khóa tài khoản', 'user.deleted': 'Đã xóa vĩnh viễn tài khoản',
  'landlord.approved': 'Đã duyệt chủ trọ', 'landlord.rejected': 'Đã từ chối hồ sơ chủ trọ',
  'landlord.suspended': 'Đã đình chỉ chủ trọ',
  'listing.published': 'Đã duyệt và đăng tin', 'listing.rejected': 'Đã từ chối tin',
  'listing.hidden': 'Đã ẩn tin', 'room.unlisted': 'Đã gỡ phòng khỏi hiển thị',
  'campaign.approved': 'Đã duyệt chương trình', 'campaign.rejected': 'Đã từ chối chương trình',
  'campaign.hidden': 'Đã ẩn chương trình', 'campaign.submitted': 'Đã gửi chương trình kiểm duyệt',
  'report.investigating': 'Đã tiếp nhận báo cáo', 'report.resolved': 'Đã giải quyết báo cáo',
  'report.dismissed': 'Đã bỏ qua báo cáo', 'review.hidden': 'Đã ẩn đánh giá', 'review.restored': 'Đã hiện lại đánh giá',
  'contract.terms.enrolled': 'Đã phát hành điều khoản hợp đồng', 'contract.version.received': 'Đã nhận bản điều khoản',
  'contract.acknowledged': 'Đã nhận hợp đồng', 'contract.ended': 'Đã kết thúc hợp đồng',
  'contract.change.submitted': 'Đã gửi đề nghị về hợp đồng', 'contract.change.accepted': 'Đã chấp nhận đề nghị',
  'contract.change.applied': 'Đã áp dụng đề nghị', 'contract.change.rejected': 'Đã từ chối đề nghị',
  'contract.change.withdrawn': 'Đã rút đề nghị', 'contract.change.cancelled': 'Đã hủy đề nghị',
  'contract.handover.submitted': 'Đã lập biên bản bàn giao', 'contract.handover.confirmed': 'Đã xác nhận biên bản',
  'contract.handover.disputed': 'Đã ghi nhận bất đồng bàn giao',
  'payment.reported_by_tenant': 'Người thuê đã báo thanh toán',
  'payment.report.confirmed': 'Đã xác nhận thanh toán', 'payment.report.rejected': 'Đã từ chối báo cáo thanh toán',
  'tenancy.departure_accepted': 'Đã xác nhận yêu cầu chuyển đi', 'tenancy.ended': 'Đã kết thúc lưu trú',
};
const auditEntities: Record<string, string> = {
  User: 'Tài khoản', LandlordProfile: 'Hồ sơ chủ trọ', RoomListing: 'Tin đăng', Room: 'Phòng trọ',
  Campaign: 'Chương trình', ReferralProgram: 'Chương trình giới thiệu', Referral: 'Lượt giới thiệu',
  ReferralCode: 'Mã giới thiệu', ViolationReport: 'Báo cáo vi phạm', Review: 'Đánh giá', Contract: 'Hợp đồng',
  RentalRequest: 'Yêu cầu thuê', Payment: 'Thanh toán', InvoiceLatePaymentReason: 'Giải trình quá hạn',
  TenantInvitation: 'Mã mời', TenancyDepartureRequest: 'Yêu cầu chuyển đi', Tenancy: 'Lưu trú',
};

function field<T>(row: Row, key: string, fallback?: T): T {
  const value = row[key];
  return (value === undefined || value === null ? fallback : value) as T;
}

function formatDate(value?: string, timeZone?: string) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('vi-VN', { dateStyle: 'medium', timeStyle: 'short', timeZone });
}

function formatMoney(value: unknown) {
  if (typeof value !== 'number' && !displayText(value, '')) return '—';
  const amount = Number(value);
  return Number.isFinite(amount) ? `${amount.toLocaleString('vi-VN')} ₫` : '—';
}

function Status({ value }: { value?: string }) {
  return <span className={`badge status-${value ?? 'unknown'}`}>{displayText(statusNames[value ?? ''], 'Chưa rõ trạng thái')}</span>;
}

function formatPercent(value: unknown) {
  if (typeof value !== 'number' && !displayText(value, '')) return '—';
  const amount = Number(value);
  return Number.isFinite(amount) ? `${amount.toLocaleString('vi-VN')}%` : '—';
}

function ListingHistory({ listingId, campaign = false, referral }: {
  listingId: string; campaign?: boolean; referral?: 'referral-programs' | 'referrals';
}) {
  const [open, setOpen] = useState(false);
  const [page, setPage] = useState(1);
  const [history, setHistory] = useState<Page<ListingDecision>>();
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (!open) return;
    let active = true;
    const path = `/v1/admin/${referral ?? (campaign ? 'campaigns' : 'listings')}/${listingId}/history?page=${page}&limit=10`;
    const read = campaign || referral ? apiPage<CampaignEvent>(path).then(result => ({
      ...result, data: result.data.map(event => ({ ...event, ...event.details })),
    })) : apiPage<ListingDecision>(path);
    void read
      .then((result) => { if (active) setHistory(result); })
      .catch(() => { if (active) setError('Chưa tải được lịch sử kiểm duyệt.'); });
    return () => { active = false; };
  }, [listingId, open, page, revision, campaign, referral]);

  function changePage(nextPage: number) {
    setHistory(undefined); setError(''); setPage(nextPage);
  }

  return (
    <div className="listing-history">
      <button type="button" className="secondary" aria-expanded={open} onClick={() => {
        if (!open) changePage(1);
        setOpen(!open);
      }}>{referral === 'referrals' ? 'Lịch sử đối soát' : 'Lịch sử kiểm duyệt'}</button>
      {open && error && <p role="alert">{error} <button type="button" className="secondary" onClick={() => {
          setError(''); setRevision((value) => value + 1);
        }}>Thử lại</button></p>}
      {open && !error && !history && <p role="status">Đang tải lịch sử…</p>}
      {open && history?.data.length === 0 && <p>Chưa có quyết định kiểm duyệt.</p>}
      {open && history && history.data.length > 0 && (
        <ol>
          {history.data.map((decision) => (
            <li key={decision.id}>
              <p><strong>{referral ? displayText(referralActions[decision.action ?? ''], displayText(statusNames[decision.status], 'Đã ghi nhận thao tác')) :
                ['PUBLISHED', 'APPROVED'].includes(decision.status) ? 'Đã phê duyệt' : displayText(statusNames[decision.status], 'Đã ghi nhận thao tác')}</strong>
                {' · '}{decision.actor.fullName}{decision.actor.username ? ` (@${decision.actor.username})` : ''}
                {' · '}<time dateTime={decision.createdAt}>{formatDate(decision.createdAt)}</time></p>
              <p>{decision.reason}</p>
            </li>
          ))}
        </ol>
      )}
      {open && history && (page > 1 || history.pagination?.hasMore) && <div className="actions">
        <button type="button" className="secondary" disabled={page === 1} onClick={() => changePage(page - 1)}>Mới hơn</button>
        <button type="button" className="secondary" disabled={!history.pagination?.hasMore} onClick={() => changePage(page + 1)}>Cũ hơn</button>
      </div>}
    </div>
  );
}

function SecureImage({ uri }: { uri: string }) {
  const [fetched, setFetched] = useState<{ uri: string; src: string }>();
  const managed = /^\/api\/media\/[a-f0-9-]{36}\.jpg$/.test(uri);
  const src = managed ? (fetched?.uri === uri ? fetched.src : '') : safeRemoteImage(uri);
  useEffect(() => {
    if (!managed) return;
    let active = true;
    let objectUrl = '';
    const path = apiUrl(uri.replace(/^\/api/, ''));
    const controller = new AbortController();
    void fetch(path, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
      headers: currentToken() ? { Authorization: `Bearer ${currentToken()}` } : {} })
      .then(async (response) => {
        if (!response.ok || response.headers.get('Content-Type')?.split(';')[0].toLowerCase() !== 'image/jpeg') throw new Error('Image unavailable');
        const blob = await response.blob();
        if (active) { objectUrl = URL.createObjectURL(blob); setFetched({ uri, src: objectUrl }); }
      }).catch(() => { if (active) setFetched(undefined); });
    return () => { active = false; controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [uri, managed]);
  return src
    ? <a href={src} target="_blank" rel="noopener noreferrer" aria-label="Mở ảnh tin phòng trọ kích thước đầy đủ"><img src={src} alt="Ảnh tin phòng trọ" loading="lazy" /></a>
    : <span className="photo-fallback">Ảnh đang tải hoặc không khả dụng</span>;
}

function safeRemoteImage(value: string) {
  if (!URL.canParse(value)) return '';
  const url = new URL(value);
  return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
}

export default function App() {
  const [menuOpen, setMenuOpen] = useState(false);
  const [user, setUser] = useState<AdminUser | null>(null);
  const [features, setFeatures] = useState<BackendFeatures>();
  const [checkingSession, setCheckingSession] = useState(Boolean(currentToken()));
  const [sessionIssue, setSessionIssue] = useState('');
  const [sessionCheck, setSessionCheck] = useState(0);
  const [section, setSection] = useState<Section>('dashboard');
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState<Row[]>([]);
  const [pagination, setPagination] = useState<Page<Row>['pagination']>();
  const [summary, setSummary] = useState<Summary | null>(null);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [role, setRole] = useState('');
  const [disabled, setDisabled] = useState('');
  const [accountStatus, setAccountStatus] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [listingConflict, setListingConflict] = useState<ListingConflict | null>(null);
  const [dialog, setDialog] = useState<ActionDialog | null>(null);
  const [deletionTarget, setDeletionTarget] = useState<AccountActionTarget | null>(null);
  const [reason, setReason] = useState('');
  const [revision, setRevision] = useState(0);
  const actionLock = useRef(false);
  const campaignsEnabled = features?.campaigns === true;

  useEffect(() => {
    if (!user) return;
    let active = true;
    void api<{ features?: BackendFeatures }>('/health').then(value => {
      if (active) setFeatures(value?.features);
    }).catch(() => {});
    return () => { active = false; };
  }, [user]);

  const load = useCallback(async (signal: AbortSignal) => {
    if (!user) return;
    setLoading(true);
    setLoadFailed(false);
    setError('');
    try {
      if (section === 'dashboard' || section === 'statistics') {
        const endpoint = section === 'dashboard' ? sections.dashboard.endpoint : sections.statistics.endpoint;
        const [data, campaigns] = await Promise.all([
          api<Summary>(endpoint),
          section === 'dashboard' && campaignsEnabled
            ? apiPage<Row>(sections.campaigns.endpoint + '?status=PENDING_REVIEW&limit=1').catch(() => undefined)
            : undefined,
        ]);
        if (signal.aborted) return;
        setSummary({ ...data, ...(campaigns?.pagination && { pendingCampaigns: campaigns.pagination.total }) });
        setRows([]);
        setPagination(undefined);
        return;
      }
      const params = new URLSearchParams({ page: String(page), limit: '20' });
      if (query.trim()) params.set('q', query.trim());
      if (section === 'referrals' && status === 'review') params.set('review', 'true');
      else if (status) params.set('status', status);
      if (role) params.set('role', role);
      if (disabled) params.set('disabled', disabled);
      if (accountStatus) params.set('account', accountStatus);
      const result = await apiPage<Row>(`${sections[section].endpoint}?${params.toString()}`);
      if (signal.aborted) return;
      if (result.pagination && page > Math.max(1, Math.ceil(result.pagination.total / result.pagination.limit))) {
        setPage(Math.max(1, Math.ceil(result.pagination.total / result.pagination.limit)));
        return;
      }
      setRows(result.data);
      setPagination(result.pagination);
      setSummary(null);
    } catch (cause) {
      if (!signal.aborted) {
        setLoadFailed(true);
        setRows([]); setSummary(null); setPagination(undefined);
        if (!currentToken()) setUser(null);
        setError(cause instanceof Error ? cause.message : 'Không tải được dữ liệu.');
      }
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }, [user, section, page, query, status, role, disabled, accountStatus, campaignsEnabled]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => void load(controller.signal), 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [load, revision]);

  useEffect(() => {
    if (!currentToken()) return;
    let active = true;
    void api<AdminUser>('/auth/me').then((me) => {
      if (!active) return;
      if (me.role !== 'admin' || me.disabled) { clearSession(); setError('Tài khoản hiện tại không có quyền quản trị.'); }
      else setUser(me);
    }).catch((cause: unknown) => {
      if (!active) return;
      if (cause instanceof AdminApiError && cause.status === 401) clearSession();
      else setSessionIssue(cause instanceof Error ? cause.message : 'Chưa xác minh được phiên đăng nhập.');
    }).finally(() => { if (active) setCheckingSession(false); });
    return () => { active = false; };
  }, [sessionCheck]);

  const login = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (actionLock.current) return;
    actionLock.current = true;
    setBusy(true); setError('');
    const form = new FormData(event.currentTarget);
    try {
      const session = await api<Session>('/auth/admin-login', 'POST', { username: form.get('username'), password: form.get('password') });
      setSession(session);
      const me = await api<AdminUser>('/auth/me');
      if (me.role !== 'admin' || me.disabled) throw new Error('Tài khoản này không có quyền quản trị.');
      setUser(me);
    } catch (cause) {
      clearSession();
      setError(cause instanceof Error ? cause.message : 'Đăng nhập không thành công.');
    } finally { setBusy(false); actionLock.current = false; }
  };

  const logout = async () => {
    try { if (currentToken()) await endSession(); }
    catch { /* Clear local session even when the server session has expired. */ }
    finally { clearSession(); setUser(null); setRows([]); setSummary(null); setDialog(null); setDeletionTarget(null); setListingConflict(null); }
  };

  const chooseSection = (key: Section) => {
    if (section !== key) {
      setLoading(true); setRows([]); setPagination(undefined); setSummary(null); setLoadFailed(false);
    }
    setSection(key); setPage(1); setQuery('');
    setStatus(key === 'campaigns' || key === 'referral-programs' ? 'PENDING_REVIEW' : key === 'referrals' ? 'review' : '');
    setRole(''); setDisabled(''); setAccountStatus(''); setNotice(''); setError('');
    setListingConflict(null);
  };

  const openAction = (title: string, path: string, method: ActionDialog['method'], body: Row, reasonKey?: string, reasonRequired = true) => {
    setReason(''); setError(''); setListingConflict(null); setDialog({ title, path, method, body, reasonKey, reasonRequired });
  };

  const confirmAction = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!dialog || actionLock.current) return;
    if (dialog.reasonRequired && reason.trim().length < 3) { setError('Vui lòng nhập lý do ít nhất 3 ký tự.'); return; }
    const listingPath = /^\/v1\/admin\/(listings|campaigns|referral-programs|referrals)\/[^/]+\/(decision|review)$/.test(dialog.path)
      ? dialog.path.slice(0, dialog.path.lastIndexOf('/'))
      : undefined;
    actionLock.current = true; setBusy(true); setError('');
    try {
      const body = { ...dialog.body, ...(dialog.reasonKey ? { [dialog.reasonKey]: reason.trim() } : {}) };
      await api<unknown>(dialog.path, dialog.method, body);
      if (listingPath) setLoading(true);
      setDialog(null); setNotice('Thao tác đã được lưu.'); setRevision((value) => value + 1);
    } catch (cause) {
      if (!currentToken()) setUser(null);
      if (listingPath && cause instanceof AdminApiError && cause.status === 409) {
        const label = listingPath.includes('/listings/') ? 'tin' : listingPath.includes('/referrals/') ? 'hồ sơ' : 'chương trình';
        const conflict = { message: `Dữ liệu ${label} đã thay đổi. Quyết định chưa được lưu. ${cause.message}` };
        setDialog(null); setReason(''); setNotice('');
        setRows([]); setPagination(undefined); setLoading(true);
        setListingConflict(conflict);
        setRevision((value) => value + 1);
        void api<{ status: string }>(listingPath).then((listing) => {
          setListingConflict((current) => current === conflict ? { ...current, status: listing.status } : current);
        }).catch(() => { /* The list reload reports any fetch error separately. */ });
      } else {
        setError(cause instanceof Error ? cause.message : 'Không thể lưu thay đổi.');
      }
    }
    finally { setBusy(false); actionLock.current = false; }
  };

  const filters = useMemo(() => {
    if (section === 'users') return <>
      <select aria-label="Lọc vai trò" value={role} onChange={(event) => { setRole(event.target.value); setPage(1); }}><option value="">Tất cả vai trò</option><option value="host">Chủ trọ</option><option value="tenant">Người thuê</option><option value="viewer">Người xem</option><option value="admin">Quản trị viên</option></select>
      <select aria-label="Lọc trạng thái tài khoản" value={disabled} onChange={(event) => { setDisabled(event.target.value); setPage(1); }}><option value="">Mọi trạng thái</option><option value="false">Đang hoạt động</option><option value="true">Đã khóa</option></select>
    </>;
    if (section === 'tenants') return <select aria-label="Lọc liên kết tài khoản" value={accountStatus} onChange={(event) => { setAccountStatus(event.target.value); setPage(1); }}><option value="">Có và chưa có tài khoản</option><option value="linked">Đã liên kết tài khoản</option><option value="unlinked">Chưa liên kết tài khoản</option></select>;
    if (section === 'landlords') return <select aria-label="Lọc trạng thái chủ trọ" value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}><option value="">Mọi trạng thái</option>{['PENDING','APPROVED','REJECTED','SUSPENDED'].map((value) => <option key={value} value={value}>{statusNames[value]}</option>)}</select>;
    if (section === 'listings') return <select aria-label="Lọc tin đăng" value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}><option value="">Mọi trạng thái</option>{['PENDING_REVIEW','PUBLISHED','REJECTED','HIDDEN','EXPIRED','DRAFT'].map((value) => <option key={value} value={value}>{statusNames[value]}</option>)}</select>;
    if (section === 'campaigns' || section === 'referral-programs') return <select aria-label="Lọc chương trình" value={status} onChange={event => { setStatus(event.target.value); setPage(1); }}>
      <option value="">Mọi trạng thái</option>
      {['PENDING_REVIEW', 'APPROVED', 'REJECTED', 'PAUSED', 'HIDDEN', ...(section === 'campaigns' ? ['EXPIRED'] : []), 'DRAFT'].map(value =>
        <option key={value} value={value}>{value === 'PAUSED' ? 'Tạm dừng' : value === 'APPROVED' ? 'Đã duyệt' : statusNames[value]}</option>)}
    </select>;
    if (section === 'referrals') return <select aria-label="Lọc hồ sơ hoa hồng" value={status}
      onChange={event => { setStatus(event.target.value); setPage(1); }}>
      <option value="">Mọi trạng thái</option><option value="review">Đang đối soát</option>
      {['AWAITING_CONTRACT', 'AWAITING_PAYMENT', 'ELIGIBLE', 'PAID', 'CANCELLED'].map(value =>
        <option key={value} value={value}>{statusNames[value]}</option>)}
    </select>;
    if (section === 'rooms') return <select aria-label="Lọc tình trạng phòng" value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}><option value="">Mọi tình trạng</option>{['vacant','occupied','reserved','maintenance'].map((value) => <option key={value} value={value}>{statusNames[value]}</option>)}</select>;
    if (section === 'reports') return <select aria-label="Lọc trạng thái báo cáo" value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}><option value="">Mọi trạng thái</option>{['pending','investigating','resolved','dismissed'].map((value) => <option key={value} value={value}>{statusNames[value]}</option>)}</select>;
    return null;
  }, [section, role, disabled, status, accountStatus]);

  if (checkingSession) return <main className="session-check"><span className="spinner" />Đang xác minh phiên đăng nhập…</main>;
  if (!user && sessionIssue) return <main className="session-check">
    <p role="alert">{sessionIssue}</p>
    <button type="button" onClick={() => { setSessionIssue(''); setCheckingSession(true); setSessionCheck(value => value + 1); }}>Thử lại</button>
    <button type="button" onClick={() => { clearSession(); setSessionIssue(''); }}>Về màn đăng nhập</button>
  </main>;
  if (!user) return <main className="login-page">
    <section className="login-card">
      <div className="login-brand"><span className="brand-mark"><Building2 size={24} /></span><div><strong>TroHome</strong><small>TRUNG TÂM QUẢN TRỊ</small></div></div>
      <div className="login-heading"><p className="eyebrow">NỀN TẢNG QUẢN LÝ & CHO THUÊ</p><h1>Chào mừng trở lại</h1><p>Đăng nhập bằng tài khoản quản trị hệ thống.</p></div>
      <form onSubmit={(event) => void login(event)}>
        <label>Tài khoản Admin<input name="username" autoComplete="username" placeholder="Tên tài khoản hoặc email" required /></label>
        <label>Mật khẩu<input name="password" type="password" autoComplete="current-password" placeholder="Nhập mật khẩu" required /></label>
        {error && <p role="alert" className="error">{error}</p>}
        <button disabled={busy}>{busy ? 'Đang đăng nhập…' : 'Đăng nhập quản trị'}</button>
      </form>
      <p className="login-footnote"><ShieldAlert size={15} /> Chỉ tài khoản Admin được cấp quyền mới có thể truy cập.</p>
    </section>
  </main>;

  const current = sections[section];
  const maxPage = pagination ? Math.max(1, Math.ceil(pagination.total / pagination.limit)) : undefined;
  const revenue = Array.isArray(summary?.revenue) ? summary.revenue : [];
  const maxRevenue = Math.max(1, ...revenue.map((item) => Number(item.amount)));
  const rentalMode = features?.roomRentalBilling === true;

  return <div className="app-shell">
    <aside className="sidebar">
      <div className="brand"><span className="brand-mark"><Building2 size={22} /></span><span>TroHome<small>QUẢN TRỊ HỆ THỐNG</small></span></div>
      <button className="secondary nav-toggle" type="button" aria-expanded={menuOpen} aria-controls="admin-navigation"
        onClick={() => setMenuOpen(open => !open)}>{menuOpen ? 'Đóng menu' : 'Menu quản trị'}</button>
      <nav id="admin-navigation" className={menuOpen ? 'nav-open' : ''} aria-label="Điều hướng quản trị">
        {menuGroups.map(group => <div className="nav-group" role="group" aria-label={group.title} key={group.title}>
          <p className="nav-caption" aria-hidden="true">{group.title}</p>
          <div className="nav-links">{group.items.map(key => {
            if (key === 'campaigns' && !features?.campaigns) return null;
            if ((key === 'referral-programs' || key === 'referrals') && !features?.referralPrograms) return null;
            const Icon = sections[key].icon;
            const active = key === section;
            const count = key === 'reports' ? Number(summary?.openReports || 0) : key === 'listings' ? Number(summary?.pendingListings || 0) : key === 'campaigns' ? Number(summary?.pendingCampaigns || 0) : 0;
            return <button key={key} className={`nav-item ${active ? 'selected' : ''}`} aria-current={active ? 'page' : undefined} onClick={() => { setMenuOpen(false); chooseSection(key); }}><Icon size={18} aria-hidden="true" /><span>{sections[key].title}</span>{count > 0 && <i>{count}</i>}</button>;
          })}</div>
        </div>)}
      </nav>
      <div className="sidebar-bottom"><div className="secure-note"><span className="secure-dot" />Kết nối bảo mật<span>Quyền quản trị đã xác minh</span></div><div className="account"><div className="avatar">{user.fullName.trim().slice(0, 1).toLocaleUpperCase('vi')}</div><div className="account-name"><strong>{user.fullName}</strong><span>Quản trị viên</span></div><button className="icon-button" title="Đăng xuất" aria-label="Đăng xuất" onClick={() => void logout()}><LogOut size={18} /></button></div></div>
    </aside>

    <main className="main-content">
      <header className="topbar"><div className="breadcrumb"><span>Quản trị</span><ChevronRight size={15} /><strong>{current.title}</strong></div><div className="topbar-right"><span className="today">{new Date().toLocaleDateString('vi-VN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</span><button className="refresh-button" onClick={() => setRevision((value) => value + 1)} disabled={loading}><RefreshCw size={16} className={loading ? 'spin' : ''} /> Làm mới</button></div></header>

      <div className="page-heading"><h1>{current.title}</h1></div>
      {error && <div role="alert" className="error banner"><AlertTriangle size={17} />{error}<button aria-label="Đóng thông báo" onClick={() => setError('')}><X size={16} /></button></div>}
      {listingConflict && <div role="alert" className="error banner">
        <AlertTriangle size={17} />
        <span>{listingConflict.message}{listingConflict.status && <> Trạng thái hiện tại <Status value={listingConflict.status} /></>}</span>
        <button aria-label="Đóng cảnh báo thay đổi" onClick={() => setListingConflict(null)}><X size={16} /></button>
      </div>}
      {notice && <div role="status" className="notice banner"><Check size={17} />{notice}<button aria-label="Đóng thông báo" onClick={() => setNotice('')}><X size={16} /></button></div>}

      {loading && (section === 'dashboard' || section === 'statistics') && <div role="status" className="loading-state"><span className="spinner" />Đang tải thống kê…</div>}
      {loadFailed && <button className="secondary" onClick={() => setRevision(value => value + 1)}>Thử tải lại</button>}
      {section === 'dashboard' && !loading && summary && <>
        <section className="dashboard-lower"><article className="panel task-panel"><div className="panel-heading"><div><h2>Công việc cần xử lý</h2><p>Ưu tiên các mục đang chờ quyết định.</p></div><Clock3 size={18} /></div>
          {features?.campaigns && <button className="task-row" onClick={() => { chooseSection('campaigns'); setStatus('PENDING_REVIEW'); }}>
            <span className="task-symbol blue"><BadgeCheck size={17} /></span><span><strong>Quảng cáo và khuyến mãi chờ duyệt</strong><small>Mở danh sách chờ kiểm duyệt</small></span>
            <b>{summary.pendingCampaigns === undefined ? '—' : Number(summary.pendingCampaigns)}</b><ChevronRight size={17} />
          </button>}
          <button className="task-row" onClick={() => { chooseSection('landlords'); setStatus('PENDING'); }}><span className="task-symbol teal"><Building2 size={17} /></span><span><strong>Hồ sơ chủ trọ chờ duyệt</strong><small>Xem hồ sơ cần xét duyệt</small></span><b>{Number(summary.pendingLandlords ?? 0)}</b><ChevronRight size={17} /></button><button className="task-row" onClick={() => { chooseSection('listings'); setStatus('PENDING_REVIEW'); }}><span className="task-symbol blue"><BadgeCheck size={17} /></span><span><strong>Tin đăng chờ duyệt</strong><small>Đối chiếu nội dung và thông tin phòng</small></span><b>{Number(summary.pendingListings ?? 0)}</b><ChevronRight size={17} /></button><button className="task-row" onClick={() => chooseSection('reports')}><span className="task-symbol rose"><ShieldAlert size={17} /></span><span><strong>Báo cáo vi phạm</strong><small>Phân loại và cập nhật kết quả xử lý</small></span><b>{Number(summary.openReports ?? 0)}</b><ChevronRight size={17} /></button></article>
          <article className="panel overview-panel"><div className="panel-heading"><div><h2>Quy mô nền tảng</h2><p>Tài sản và hoạt động đang được quản lý.</p></div><Activity size={18} /></div><div className="overview-row"><span>Khu trọ</span><strong>{Number(summary.properties ?? 0).toLocaleString('vi-VN')}</strong></div><div className="overview-row"><span>Tin đang công khai</span><strong>{Number(summary.publishedListings ?? 0).toLocaleString('vi-VN')}</strong></div>{!rentalMode && <div className="overview-row"><span>Hợp đồng đang hiệu lực</span><strong>{Number(summary.activeContracts ?? 0).toLocaleString('vi-VN')}</strong></div>}<div className="overview-row"><span>Phòng đang có khách</span><strong>{Number(summary.occupiedRooms ?? 0).toLocaleString('vi-VN')}</strong></div><button className="link-button" onClick={() => chooseSection('statistics')}>Xem thống kê chi tiết <ArrowUpRight size={15} /></button></article></section>
      </>}

      {section === 'statistics' && !loading && summary && <>
        <div className="metrics-grid stats-grid">{[
          ['users','Người dùng'],['landlords','Chủ trọ được duyệt'],['tenants','Hồ sơ người thuê'],['rooms','Phòng trong hệ thống'],['occupiedRooms','Phòng đang thuê'],...(!rentalMode ? [['activeContracts','Hợp đồng hiệu lực']] : []),['invoices','Hóa đơn đã tạo'],['openReports','Báo cáo đang mở'],
        ].map(([key,label]) => <article className="metric-card compact" key={key}><p>{label}</p><strong>{Number(summary[key] ?? 0).toLocaleString('vi-VN')}</strong></article>)}</div>
        <article className="panel chart-panel"><div className="panel-heading"><div><h2>Tiền thuê đã ghi nhận</h2><p>Tổng tiền từ hóa đơn đã thu, theo tháng (giờ Việt Nam).</p></div><span className="chart-period">Theo tháng</span></div>{revenue.length === 0 ? <div className="empty-state">Chưa có khoản thu nào được ghi nhận.</div> : <div className="bar-chart">{[...revenue].reverse().map((month) => <div className="bar-column" key={month.month} title={`${month.paidInvoices} hóa đơn · ${formatMoney(month.amount)}`}><span className="bar-value">{formatMoney(month.amount)}</span><div className="bar-track"><div className="bar-fill" style={{ height: `${Math.max(4, Number(month.amount) / maxRevenue * 100)}%` }} /></div><strong>{month.month}</strong><small>{month.paidInvoices} hóa đơn</small></div>)}</div>}<div className="chart-footnote"><ArrowDownRight size={15} /> Thống kê dựa trên hóa đơn đã thanh toán trong cơ sở dữ liệu.</div></article>
      </>}

      {!['dashboard','statistics'].includes(section) && <>
        <div className="list-toolbar"><label className="search-field"><Search size={17} /><input aria-label="Tìm kiếm" maxLength={100} value={query} onChange={(event) => { setQuery(event.target.value); setPage(1); }} placeholder={section === 'users' ? 'Tìm theo tên, tài khoản, số điện thoại…' : section === 'tenants' ? 'Tìm tên, số điện thoại, giấy tờ…' : section === 'rooms' ? 'Tìm mã phòng, khu trọ, chủ trọ…' : 'Tìm trong danh sách…'} /></label>{filters}<span className="result-count">{pagination ? `${pagination.total.toLocaleString('vi-VN')} kết quả` : `${rows.length} kết quả`}</span></div>
        {loading ? <div className="loading-state"><span className="spinner" />Đang tải dữ liệu…</div> : loadFailed ? null : rows.length === 0 ? <div className="empty-state panel">Không tìm thấy dữ liệu phù hợp với bộ lọc hiện tại.</div> : <div className="records">{rows.map((row, index) => renderRow(section, row, index, openAction, features?.referralPrograms === true, features?.accountDeletion ? setDeletionTarget : undefined, rentalMode))}</div>}
        {!!pagination && <footer className="pagination"><span>Trang {pagination.page}{maxPage ? ` / ${maxPage}` : ''}</span><div><button className="secondary page-button" disabled={page <= 1 || loading} onClick={() => setPage((value) => Math.max(1, value - 1))}><ChevronLeft size={17} />Trước</button><button className="secondary page-button" disabled={!pagination.hasMore || loading} onClick={() => setPage((value) => value + 1)}>Sau<ChevronRight size={17} /></button></div></footer>}
      </>}
    </main>

    {deletionTarget && <AccountDeletionDialog key={deletionTarget.id} target={deletionTarget}
      roleLabel={roleNames[deletionTarget.role]} close={() => setDeletionTarget(null)}
      deleted={() => refreshDeletedAccount(deletionTarget.id, true)}
      unavailable={() => refreshDeletedAccount(deletionTarget.id, false)}
      lockAccount={() => { setDeletionTarget(null); openAccountLock(deletionTarget, openAction); }} />}
    {dialog && <div className="backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) setDialog(null); }}><form className="dialog" role="dialog" aria-modal="true" aria-labelledby="decision-title" onSubmit={(event) => void confirmAction(event)}><button className="dialog-close" type="button" aria-label="Đóng" disabled={busy} onClick={() => setDialog(null)}><X size={18} /></button><span className="dialog-icon"><ShieldAlert size={20} /></span><h2 id="decision-title">{dialog.title}</h2><p className="dialog-description">{dialog.reasonRequired ? 'Lý do sẽ được lưu vào nhật ký quản trị và thông báo liên quan.' : dialog.path.startsWith('/v1/admin/campaigns/') ? 'Xác nhận phê duyệt nội dung và điều kiện của chương trình.' : 'Xác nhận thay đổi trạng thái hiển thị của phòng.'}</p>{dialog.reasonRequired && <label>Lý do / ghi chú<textarea value={reason} onChange={(event) => setReason(event.target.value)} minLength={3} maxLength={2000} rows={4} required autoFocus placeholder="Nhập lý do rõ ràng…" /></label>}{error && <p role="alert" className="error">{error}</p>}<div className="actions"><button disabled={busy}>{busy ? 'Đang lưu…' : 'Xác nhận'}</button><button type="button" className="secondary" disabled={busy} onClick={() => setDialog(null)}>Hủy</button></div></form></div>}
  </div>;

  function refreshDeletedAccount(accountId: string, confirmed: boolean) {
    setDeletionTarget(null);
    setRows(current => current.filter(row => rowAccountId(section, row) !== accountId));
    setNotice(confirmed ? 'Xóa tài khoản thành công.' : 'Tài khoản không còn trong hệ thống. Danh sách đã được cập nhật.');
    setRevision(value => value + 1);
  }
}

type OpenAction = (title: string, path: string, method: ActionDialog['method'], body: Row, reasonKey?: string, reasonRequired?: boolean) => void;

function rowAccountId(section: Section, row: Row) {
  if (section === 'users') return field<string>(row, 'id');
  if (section === 'landlords') return field<string>(row, 'userId');
  if (section === 'tenants') return field<string>(field<Row>(row, 'user', {}) ?? {}, 'id');
}

function openAccountLock(target: AccountActionTarget, openAction: OpenAction) {
  openAction(target.disabled ? 'Mở khóa tài khoản' : 'Khóa tài khoản', '/admin/users/' + target.id, 'PATCH',
    { disabled: !target.disabled }, 'reason');
}

function linkedAccount(row: Row, id: string, role: 'tenant' | 'host', name: string): AccountActionTarget {
  return { id, role, fullName: field<string>(row, 'fullName', name), username: field<string>(row, 'username', '—'),
    email: field<string | null>(row, 'email', null), disabled: field<boolean>(row, 'disabled', false) };
}

function AccountRowActions({ target, openAction, openDeletion }: {
  target: AccountActionTarget; openAction: OpenAction; openDeletion?: (target: AccountActionTarget) => void;
}) {
  if (target.role === 'admin') return null;
  return <div className="actions">
    <button className={target.disabled ? '' : 'secondary'} onClick={() => openAccountLock(target, openAction)}>
      {target.disabled ? 'Mở khóa' : 'Khóa tài khoản'}
    </button>
    {openDeletion && <button className="danger-outline" onClick={() => openDeletion(target)}>Xóa vĩnh viễn</button>}
  </div>;
}

function renderRow(section: Section, row: Row, index: number, openAction: OpenAction, canApproveReferral = false, openDeletion?: (target: AccountActionTarget) => void, rentalMode = false) {
  const id = field<string>(row, 'id', field<string>(row, 'userId', String(index)));
  const status = field<string>(row, 'status', '');
  const user = field<Row | null>(row, 'user', null);
  const room = field<Row | null>(row, 'room', null);
  const property = field<Row | null>((section === 'rooms' ? row : room) ?? {}, 'property', null);
  const owner = field<Row | null>(property ?? {}, 'owner', null);
  const reportRoom = field<Row | null>(row, 'room', null);
  const reportProperty = field<Row | null>(reportRoom ?? {}, 'property', null);
  const actor = field<Row | null>(row, 'actor', null);

  if (section === 'users') {
    const target = row as unknown as AdminUser;
    const name = displayText(target.fullName, 'Người dùng');
    return <article className="record user-record" key={id}>
      <div className="record-main"><div className="avatar large">{name.slice(0, 1).toLocaleUpperCase('vi')}</div>
        <div className="record-content"><div className="record-title"><h2>{name}</h2><Status value={target.disabled ? 'disabled' : 'active'} /></div>
          <div className="detail-grid"><span><b>Tài khoản</b>{displayText(target.username)}</span><span><b>Vai trò</b>{displayText(roleNames[target.role], 'Chưa rõ vai trò')}</span><span><b>Điện thoại</b>{displayText(target.phone)}</span><span><b>Ngày tạo</b>{formatDate(target.createdAt)}</span></div>
        </div>
      </div>
      <AccountRowActions target={target} openAction={openAction} openDeletion={openDeletion} />
    </article>;
  }

  if (section === 'tenants') {
    const linkedUser = field<Row | null>(row, 'user', null);
    const links = field<Row[]>(row, 'landlordLinks', []);
    const counts = field<Row>(row, '_count', {});
    const accountId = rowAccountId(section, row);
    const target = linkedUser && accountId ? linkedAccount(linkedUser, accountId, 'tenant', field<string>(row, 'fullName', 'Người thuê')) : null;
    return <article className="record" key={id}><div className="record-title"><div><p className="eyebrow">HỒ SƠ NGƯỜI THUÊ</p><h2>{field<string>(row, 'fullName', 'Người thuê')}</h2></div>
      {target ? <Status value={target.disabled ? 'disabled' : 'active'} /> : <span className="badge">Chưa có tài khoản</span>}
      </div><div className="detail-grid"><span><b>Điện thoại</b>{field<string>(row, 'phone', '—')}</span><span><b>Số giấy tờ</b>{field<string>(row, 'idNumber', 'Chưa cung cấp')}</span><span><b>Tài khoản liên kết</b>{field<string>(linkedUser ?? {}, 'username', '—')}</span>{!rentalMode && <span><b>Hợp đồng</b>{String(counts.contracts ?? 0)}</span>}</div><p className="muted-line">Chủ trọ liên kết: {links.length ? links.map((link) => field<string>(field<Row>(link, 'owner', {}), 'fullName', 'Chủ trọ')).join(' · ') : 'Chưa có'}</p>{field<string>(row, 'note') && <p className="description">Ghi chú: {field<string>(row, 'note')}</p>}
      {target && <AccountRowActions target={target} openAction={openAction} openDeletion={openDeletion} />}
    </article>;
  }

  if (section === 'landlords') {
    const profileUser = user ?? {};
    const accountId = rowAccountId(section, row);
    const name = field<string>(row, 'displayName', field<string>(profileUser, 'fullName', 'Chủ trọ'));
    const target = accountId ? linkedAccount(profileUser, accountId, 'host', name) : null;
    const version = Number(row.version);
    const statusPath = '/v1/admin/landlords/' + accountId + '/status';
    return <article className="record" key={id}>
      <div className="record-title"><div><p className="eyebrow">HỒ SƠ CHỦ TRỌ</p><h2>{name}</h2></div><Status value={status} />
        {target?.disabled && <Status value="disabled" />}
      </div>
      <div className="detail-grid"><span><b>Tài khoản</b>{field<string>(profileUser, 'username', '—')}</span><span><b>Điện thoại</b>{field<string>(profileUser, 'phone', '—')}</span><span><b>Email</b>{field<string>(profileUser, 'email', '—')}</span><span><b>Cập nhật</b>{formatDate(field<string>(row, 'updatedAt'))}</span></div>
      <p className="description">{field<string>(row, 'bio', 'Chưa có giới thiệu.')}</p>
      {field<string>(row, 'statusReason') && <p className="muted-line">Ghi chú trạng thái: {field<string>(row, 'statusReason')}</p>}
      {target && <>
        <div className="actions">
          {status === 'APPROVED' ? <button className="secondary" onClick={() => openAction('Đình chỉ chủ trọ', statusPath, 'POST', { status: 'SUSPENDED', version }, 'reason')}>Đình chỉ</button>
            : <button onClick={() => openAction('Kích hoạt / khôi phục tài khoản chủ trọ', statusPath, 'POST', { status: 'APPROVED', version }, 'reason')}>{status === 'PENDING' ? 'Phê duyệt' : 'Khôi phục'}</button>}
          {status === 'PENDING' && <button className="secondary" onClick={() => openAction('Từ chối hồ sơ chủ trọ', statusPath, 'POST', { status: 'REJECTED', version }, 'reason')}>Từ chối</button>}
        </div>
        <AccountRowActions target={target} openAction={openAction} openDeletion={openDeletion} />
      </>}
    </article>;
  }

  if (section === 'listings') {
    const images = field<string[]>(row, 'images', []);
    const maxOccupants = field<number>(room ?? {}, 'maxOccupants');
    return (
      <article className="record" key={id}>
        <div className="record-title">
          <div>
            <p className="eyebrow">{field<string>(property ?? {}, 'name', field<string>(row, 'address', 'Tin đăng'))} · Phòng {field<string>(room ?? {}, 'code', '—')}</p>
            <h2>{field<string>(row, 'title', 'Tin đăng')}</h2>
          </div>
          <Status value={status} />
        </div>
        <div className="detail-grid">
          <span><b>Chủ trọ</b>{field<string>(owner ?? {}, 'fullName', '—')} · @{field<string>(owner ?? {}, 'username', '—')}</span>
          <span><b>Địa chỉ</b>{field<string>(row, 'address', '—')}</span>
          <span><b>Giá thuê</b>{formatMoney(row.price)} / tháng</span>
          <span><b>Diện tích</b>{String(row.area ?? '—')} m²</span>
          <span><b>Sức chứa</b>{maxOccupants === undefined ? '—' : `${maxOccupants} người`}</span>
          <span><b>Cập nhật</b>{formatDate(field<string>(row, 'updatedAt'))}</span>
        </div>
        <p className="description">{field<string>(row, 'description', '')}</p>
        {images.length > 0 && <div className="photos">{images.map((uri) => <SecureImage uri={uri} key={uri} />)}</div>}
        {field<string[]>(row, 'amenities', []).length > 0 && <p className="muted-line">{field<string[]>(row, 'amenities', []).join(' · ')}</p>}
        {field<string>(row, 'decisionNote') && <p className="muted-line">Ghi chú kiểm duyệt: {field<string>(row, 'decisionNote')}</p>}
        <div className="actions">
          {status === 'PENDING_REVIEW' && <>
            <button onClick={() => openAction('Duyệt và đăng tin', `/v1/admin/listings/${id}/decision`, 'POST', { status: 'PUBLISHED', version: Number(row.version) }, 'reason')}>Duyệt và đăng</button>
            <button className="secondary" onClick={() => openAction('Từ chối tin đăng', `/v1/admin/listings/${id}/decision`, 'POST', { status: 'REJECTED', version: Number(row.version) }, 'reason')}>Từ chối</button>
          </>}
          {status === 'PUBLISHED' && <button className="secondary" onClick={() => openAction('Ẩn tin đăng', `/v1/admin/listings/${id}/decision`, 'POST', { status: 'HIDDEN', version: Number(row.version) }, 'reason')}>Ẩn tin</button>}
        </div>
        <ListingHistory listingId={id} />
      </article>
    );
  }

  if (section === 'campaigns') {
    const property = field<Row>(row, 'property', {});
    const landlord = field<Row>(row, 'owner', {});
    const effective = field<string>(row, 'effectiveStatus', status);
    const promotion = row.kind === 'PROMOTION';
    const path = '/v1/admin/campaigns/' + id + '/decision';
    const version = Number(row.version);
    return <article className="record" key={id + ':' + version}>
      <div className="record-title">
        <h2>{field<string>(row, 'title', 'Chương trình')}</h2>
        {effective === 'PAUSED' || effective === 'APPROVED'
          ? <span className={`badge status-${effective}`}>{effective === 'PAUSED' ? 'Tạm dừng' : 'Đã duyệt'}</span>
          : <Status value={effective} />}
      </div>
      <div className="detail-grid">
        <span><b>Loại</b>{promotion ? 'Khuyến mãi tiền thuê' : 'Quảng cáo miễn phí'}</span>
        <span><b>Chủ trọ</b>{field<string>(landlord, 'fullName', '—')}</span>
        <span><b>Khu trọ</b>{field<string>(property, 'name', '—')}</span>
        <span><b>Phòng áp dụng</b>{room ? field<string>(room, 'code', '—') : 'Các phòng đủ điều kiện của khu'}</span>
        <span><b>Bắt đầu tiếp nhận (giờ Việt Nam)</b>{formatDate(field<string>(row, 'startsAt'), 'Asia/Ho_Chi_Minh')}</span>
        <span><b>Kết thúc tiếp nhận (giờ Việt Nam)</b>{formatDate(field<string>(row, 'endsAt'), 'Asia/Ho_Chi_Minh')}</span>
        {promotion && <span><b>Số kỳ giảm tiền thuê</b>{field<number>(row, 'discountPeriods', 1)} kỳ liên tiếp</span>}
        {promotion && <span><b>Mức giảm</b>{row.discountType === 'PERCENT' ? formatPercent(row.discountValue) : formatMoney(row.discountValue)}</span>}
      </div>
      <p className="description">{field<string>(row, 'description')}</p>
      {Boolean(row.conditions) && <p className="muted-line">Điều kiện: {displayText(row.conditions)}</p>}
      {Boolean(row.decisionReason) && <p className="muted-line">Lý do: {displayText(row.decisionReason)}</p>}
      <div className="actions">
        {status === 'PENDING_REVIEW' && <>
          <button onClick={() => openAction('Phê duyệt chương trình', path, 'POST', { status: 'APPROVED', version }, undefined, false)}>Phê duyệt</button>
          <button className="secondary" onClick={() => openAction('Từ chối chương trình', path, 'POST', { status: 'REJECTED', version }, 'reason')}>Từ chối</button>
        </>}
        {['APPROVED', 'PAUSED'].includes(status) && <button className="secondary"
          onClick={() => openAction('Ẩn chương trình', path, 'POST', { status: 'HIDDEN', version }, 'reason')}>Ẩn chương trình</button>}
      </div>
      <ListingHistory listingId={id} campaign />
    </article>;
  }

  if (section === 'referral-programs') {
    const path = '/v1/admin/referral-programs/' + id + '/decision';
    const version = Number(row.version);
    const expired = status === 'APPROVED' && new Date(String(row.endsAt)).getTime() <= Date.now();
    return <article className="record" key={id + ':' + version}>
      <div className="record-title"><h2>{field<string>(row, 'title')}</h2>
        {status === 'APPROVED' && !expired ? <span className="badge status-APPROVED">Đã duyệt</span> :
          <Status value={expired ? 'EXPIRED' : status} />}
      </div>
      <div className="detail-grid">
        <span><b>Chủ trọ</b>{field<string>(field<Row>(row, 'owner', {}), 'fullName', '—')}</span>
        <span><b>Khu trọ</b>{field<string>(field<Row>(row, 'property', {}), 'name', '—')}</span>
        <span><b>Phạm vi</b>{room ? 'Phòng ' + field<string>(room, 'code', '—') : 'Toàn khu trọ'}</span>
        <span><b>Hoa hồng</b>{row.rateType === 'PERCENT' ? formatPercent(row.rateValue) : formatMoney(row.rateValue)}</span>
        <span><b>Bắt đầu (giờ Việt Nam)</b>{formatDate(field<string>(row, 'startsAt'), 'Asia/Ho_Chi_Minh')}</span>
        <span><b>Kết thúc (giờ Việt Nam)</b>{formatDate(field<string>(row, 'endsAt'), 'Asia/Ho_Chi_Minh')}</span>
      </div>
      <p className="description">{field<string>(row, 'conditions')}</p>
      {!!row.reason && <p className="muted-line">Lý do · {displayText(row.reason)}</p>}
      {status === 'PENDING_REVIEW' && !canApproveReferral && <p className="muted-line">Đang tạm dừng phê duyệt chương trình mới.</p>}
      <div className="actions">
        {status === 'PENDING_REVIEW' && <>
          {canApproveReferral && <button onClick={() => openAction('Phê duyệt giới thiệu', path, 'POST', { status: 'APPROVED', version }, undefined, false)}>Phê duyệt</button>}
          <button className="secondary" onClick={() => openAction('Từ chối giới thiệu', path, 'POST', { status: 'REJECTED', version }, 'reason')}>Từ chối</button>
        </>}
        {['APPROVED', 'PAUSED'].includes(status) && <button className="secondary"
          onClick={() => openAction('Ẩn chương trình giới thiệu', path, 'POST', { status: 'HIDDEN', version }, 'reason')}>Ẩn chương trình</button>}
      </div>
      <ListingHistory listingId={id} referral="referral-programs" />
    </article>;
  }

  if (section === 'referrals') {
    const path = '/v1/admin/referrals/' + id + '/review';
    const version = Number(row.version);
    const review = row.reviewRequired === true;
    const payout = field<Row | null>(row, 'payout', null);
    const reviewAction = (title: string, action: string) => openAction(title, path, 'POST', { version, action }, 'reason');
    return <article className="record" key={id + ':' + version}>
      <div className="record-title"><h2>{field<string>(row, 'title')}</h2><Status value={status} /></div>
      {review && <p className="muted-line">{status === 'PAID' ? 'Khoản đã chi cần đối soát' : 'Tạm giữ để đối soát'}</p>}
      <div className="detail-grid">
        <span><b>Người giới thiệu</b>{field<string>(field<Row>(row, 'referrer', {}), 'fullName', '—')}</span>
        <span><b>Người được giới thiệu</b>{field<string>(field<Row>(row, 'referred', {}), 'fullName', '—')}</span>
        <span><b>Tiền thuê kỳ đầu</b>{row.rentBasis != null ? formatMoney(row.rentBasis) : '—'}</span>
        <span><b>Hoa hồng</b>{row.amount != null ? formatMoney(row.amount) : '—'}</span>
        {payout && <span><b>Mã đối soát chi</b>{field<string>(payout, 'reference', '—')}</span>}
      </div>
      {status !== 'CANCELLED' && <div className="actions">
        {!review && <button className="secondary" onClick={() => reviewAction('Đưa hồ sơ vào đối soát', 'hold')}>Đưa vào đối soát</button>}
        {review && <button onClick={() => reviewAction('Ghi kết quả và hoàn tất đối soát', 'clear')}>Hoàn tất đối soát</button>}
        {review && status !== 'PAID' && <button className="secondary" onClick={() => reviewAction('Hủy hoa hồng đang tạm giữ', 'cancel')}>Hủy hoa hồng</button>}
      </div>}
      <ListingHistory listingId={id} referral="referrals" />
    </article>;
  }

  if (section === 'rooms') {
    const isListed = Boolean(row.listed);
    return <article className="record" key={id}><div className="record-title"><div><p className="eyebrow">{field<string>(property ?? {}, 'name', 'Khu trọ')}</p><h2>Phòng {field<string>(row, 'code', '—')}</h2></div><div className="badge-stack"><Status value={field<string>(row, 'status')} /><Status value={isListed ? 'PUBLISHED' : 'HIDDEN'} /></div></div><div className="detail-grid"><span><b>Chủ trọ</b>{field<string>(owner ?? {}, 'fullName', '—')} · @{field<string>(owner ?? {}, 'username', '—')}</span><span><b>Địa chỉ</b>{field<string>(property ?? {}, 'address', '—')}</span><span><b>Giá thuê</b>{formatMoney(row.price)} / tháng</span><span><b>Diện tích</b>{String(row.area ?? '—')} m²</span><span><b>Sức chứa</b>{String(row.currentOccupantsCount ?? 0)} / {String(row.maxOccupants ?? 1)} người</span><span><b>Cập nhật</b>{formatDate(field<string>(row, 'updatedAt'))}</span></div>{field<string>(row, 'description') && <p className="description">{field<string>(row, 'description')}</p>}{isListed && <div className="actions"><button className="secondary" onClick={() => openAction('Gỡ phòng khỏi hiển thị', `/admin/rooms/${id}`, 'PATCH', { listed: false }, undefined, false)}>Gỡ hiển thị</button></div>}</article>;
  }

  if (section === 'reports') {
    const review = field<Row | null>(row, 'review', null);
    const reviewId = field<string>(review ?? {}, 'id');
    return <article className="record" key={id}><div className="record-title"><div><p className="eyebrow">BÁO CÁO · {formatDate(field<string>(row, 'createdAt'))}</p><h2>{field<string>(reportRoom ?? {}, 'code', 'Phòng')} · {field<string>(reportProperty ?? {}, 'name', 'Khu trọ')}</h2></div><Status value={status} /></div><div className="detail-grid"><span><b>Người báo cáo</b>{field<string>(field<Row>(row, 'reporter', {}), 'fullName', '—')} · @{field<string>(field<Row>(row, 'reporter', {}), 'username', '—')}</span><span><b>Chủ trọ</b>{field<string>(field<Row>(reportProperty ?? {}, 'owner', {}), 'fullName', '—')}</span></div><p className="description">{field<string>(row, 'reason', 'Không có nội dung.')}</p>{review && <div className="description">
      <b>Đánh giá bị báo cáo · {field<number>(review, 'rating')}/5</b>
      <p>{field<string>(review, 'comment')}</p>
      <button className="secondary" onClick={() => openAction(review.hiddenAt ? 'Hiện lại đánh giá' : 'Ẩn đánh giá',
        '/admin/reviews/' + reviewId, 'PATCH', { hidden: !review.hiddenAt }, 'moderationReason', !review.hiddenAt)}>
        {review.hiddenAt ? 'Hiện lại đánh giá' : 'Ẩn đánh giá'}
      </button>
    </div>}{field<string>(row, 'resolutionNote') && <p className="muted-line">Kết quả xử lý: {field<string>(row, 'resolutionNote')}</p>}{!['resolved','dismissed'].includes(status) && <div className="actions">{status === 'pending' && <button className="secondary" onClick={() => openAction('Tiếp nhận báo cáo', `/admin/reports/${id}`, 'PATCH', { status: 'investigating' }, 'resolutionNote')}>Đang xử lý</button>}<button onClick={() => openAction('Đánh dấu đã giải quyết', `/admin/reports/${id}`, 'PATCH', { status: 'resolved' }, 'resolutionNote')}>Đã giải quyết</button><button className="secondary" onClick={() => openAction('Bỏ qua báo cáo', `/admin/reports/${id}`, 'PATCH', { status: 'dismissed' }, 'resolutionNote')}>Bỏ qua</button></div>}</article>;
  }

  if (section === 'audit') {
    const details = field<Row>(row, 'details', {});
    const reason = displayText(details.reason, displayText(details.resolutionNote, displayText(details.decisionNote, '')));
    const requestCode = displayText(row.requestId, '');
    const username = displayText(actor?.username, '');
    const status = displayText(statusNames[displayText(details.status, '')], '');
    return <article className="record audit-record" key={id}>
      <div className="audit-icon"><Activity size={18} /></div>
      <div className="audit-content">
        <div className="record-title">
          <div><h2>{displayText(auditActions[displayText(row.action, '')], 'Đã ghi nhận thao tác')}</h2>
            <p className="muted-line">{displayText(auditEntities[displayText(row.entityType, '')], 'Hoạt động hệ thống')}</p></div>
          <time>{formatDate(field<string>(row, 'createdAt'))}</time>
        </div>
        <p>Thực hiện bởi <strong>{displayText(actor?.fullName, 'Hệ thống')}{username ? ` (@${username})` : ''}</strong></p>
        {reason && <p>Lý do: {reason}</p>}
        {status && <p>Trạng thái: {status}</p>}
        {requestCode && <p className="muted-line">Mã yêu cầu: {requestCode}</p>}
      </div>
    </article>;
  }

  return <article className="record" key={id}><div className="record-title"><h2>{field<string>(row, 'displayName', 'Chủ trọ')}</h2><Status value={status} /></div><p>{field<string>(row, 'bio', 'Chưa có giới thiệu')}</p></article>;
}
