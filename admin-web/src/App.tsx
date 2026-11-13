import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  Activity, AlertTriangle, ArrowDownRight, ArrowUpRight, BadgeCheck, Building2,
  ChartNoAxesCombined, Check, ChevronLeft, ChevronRight,
  Clock3, Home, LayoutDashboard, LogOut, RefreshCw, Search, ShieldAlert,
  Users, X,
} from 'lucide-react';
import { api, apiPage, apiUrl, clearSession, currentToken, endSession, setSession, type AdminUser, type Page, type Session } from './api';
import './style.css';

type Section = 'dashboard' | 'users' | 'tenants' | 'landlords' | 'listings' | 'rooms' | 'reports' | 'statistics' | 'audit';
type Row = Record<string, unknown>;
type Summary = Record<string, number | Array<{ month: string; paidInvoices: number; amount: string }>>;
type ActionDialog = { title: string; path: string; method: 'PATCH' | 'POST'; body: Row; reasonKey?: string; reasonRequired?: boolean };

const sections: Record<Section, { title: string; endpoint: string; icon: typeof LayoutDashboard }> = {
  dashboard: { title: 'Tổng quan hệ thống', endpoint: '/v1/admin/dashboard', icon: LayoutDashboard },
  users: { title: 'Quản lý người dùng', endpoint: '/admin/users', icon: Users },
  tenants: { title: 'Hồ sơ người thuê', endpoint: '/admin/tenants', icon: Users },
  landlords: { title: 'Quản lý chủ trọ', endpoint: '/v1/admin/landlords', icon: Building2 },
  listings: { title: 'Kiểm duyệt tin đăng', endpoint: '/v1/admin/listings', icon: BadgeCheck },
  rooms: { title: 'Quản lý phòng trọ', endpoint: '/admin/rooms', icon: Home },
  reports: { title: 'Báo cáo vi phạm', endpoint: '/admin/reports', icon: ShieldAlert },
  statistics: { title: 'Thống kê hệ thống', endpoint: '/v1/admin/statistics/overview', icon: ChartNoAxesCombined },
  audit: { title: 'Nhật ký hoạt động Admin', endpoint: '/v1/admin/audit-logs', icon: Activity },
};

const roleNames: Record<string, string> = { admin: 'Quản trị viên', host: 'Chủ trọ', tenant: 'Người thuê', viewer: 'Người xem' };
const statusNames: Record<string, string> = {
  active: 'Hoạt động', disabled: 'Đã khóa',
  pending: 'Chờ xử lý', approved: 'Đã duyệt', rejected: 'Từ chối', investigating: 'Đang xử lý', resolved: 'Đã giải quyết', dismissed: 'Đã bỏ qua',
  PENDING: 'Cần quản lý', APPROVED: 'Đang hoạt động', REJECTED: 'Đã từ chối', SUSPENDED: 'Đang đình chỉ', DRAFT: 'Bản nháp', PENDING_REVIEW: 'Chờ kiểm duyệt', PUBLISHED: 'Đang hiển thị', HIDDEN: 'Đã ẩn', EXPIRED: 'Hết hạn',
  vacant: 'Phòng trống', occupied: 'Đang thuê', reserved: 'Đã giữ chỗ', maintenance: 'Đang bảo trì',
};

function field<T>(row: Row, key: string, fallback?: T): T {
  const value = row[key];
  return (value === undefined || value === null ? fallback : value) as T;
}

function formatDate(value?: string) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('vi-VN', { dateStyle: 'medium', timeStyle: 'short' });
}

function formatMoney(value: unknown) {
  const amount = Number(value);
  return Number.isFinite(amount) ? `${amount.toLocaleString('vi-VN')} ₫` : '—';
}

function Status({ value }: { value?: string }) {
  return <span className={`badge status-${value ?? 'unknown'}`}>{statusNames[value ?? ''] ?? value ?? 'Chưa rõ'}</span>;
}

function SecureImage({ uri }: { uri: string }) {
  const [fetchedSrc, setFetchedSrc] = useState('');
  const src = uri.startsWith('/api/') ? fetchedSrc : uri;
  useEffect(() => {
    if (!uri.startsWith('/api/')) return;
    let active = true;
    let objectUrl = '';
    const path = apiUrl(uri.replace(/^\/api/, ''));
    void fetch(path, { headers: currentToken() ? { Authorization: `Bearer ${currentToken()}` } : {} })
      .then(async (response) => {
        if (!response.ok) throw new Error('Image unavailable');
        const blob = await response.blob();
        if (active) { objectUrl = URL.createObjectURL(blob); setFetchedSrc(objectUrl); }
      }).catch(() => { if (active) setFetchedSrc(''); });
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [uri]);
  return src ? <img src={src} alt="Ảnh tin phòng trọ" loading="lazy" /> : <span className="photo-fallback">Ảnh đang tải hoặc không khả dụng</span>;
}

export default function App() {
  const [user, setUser] = useState<AdminUser | null>(null);
  const [checkingSession, setCheckingSession] = useState(Boolean(currentToken()));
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
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [dialog, setDialog] = useState<ActionDialog | null>(null);
  const [reason, setReason] = useState('');
  const [revision, setRevision] = useState(0);
  const actionLock = useRef(false);
  const loadSequence = useRef(0);

  const load = useCallback(async () => {
    if (!user) return;
    const sequence = ++loadSequence.current;
    setLoading(true);
    setError('');
    try {
      if (section === 'dashboard' || section === 'statistics') {
        const endpoint = section === 'dashboard' ? sections.dashboard.endpoint : sections.statistics.endpoint;
        const data = await api<Summary>(endpoint);
        if (sequence !== loadSequence.current) return;
        setSummary(data);
        setRows([]);
        setPagination(undefined);
        return;
      }
      const params = new URLSearchParams({ page: String(page), limit: '20' });
      if (query.trim()) params.set('q', query.trim());
      if (status) params.set('status', status);
      if (role) params.set('role', role);
      if (disabled) params.set('disabled', disabled);
      if (accountStatus) params.set('account', accountStatus);
      const result = await apiPage<Row>(`${sections[section].endpoint}?${params.toString()}`);
      if (sequence !== loadSequence.current) return;
      setRows(result.data);
      setPagination(result.pagination);
      setSummary(null);
    } catch (cause) {
      if (sequence === loadSequence.current) {
        if (!currentToken()) setUser(null);
        setError(cause instanceof Error ? cause.message : 'Không tải được dữ liệu.');
      }
    } finally {
      if (sequence === loadSequence.current) setLoading(false);
    }
  }, [user, section, page, query, status, role, disabled, accountStatus]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load, revision]);

  useEffect(() => {
    if (!currentToken()) return;
    let active = true;
    void api<AdminUser>('/auth/me').then((me) => {
      if (!active) return;
      if (me.role !== 'admin' || me.disabled) { clearSession(); setError('Tài khoản hiện tại không có quyền quản trị.'); }
      else setUser(me);
    }).catch(() => { clearSession(); }).finally(() => { if (active) setCheckingSession(false); });
    return () => { active = false; };
  }, []);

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
    finally { clearSession(); setUser(null); setRows([]); setSummary(null); setDialog(null); }
  };

  const chooseSection = (key: Section) => {
    setSection(key); setPage(1); setQuery(''); setStatus(''); setRole(''); setDisabled(''); setAccountStatus(''); setNotice(''); setError('');
  };

  const openAction = (title: string, path: string, method: ActionDialog['method'], body: Row, reasonKey?: string, reasonRequired = true) => {
    setReason(''); setError(''); setDialog({ title, path, method, body, reasonKey, reasonRequired });
  };

  const confirmAction = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!dialog || actionLock.current) return;
    if (dialog.reasonRequired && reason.trim().length < 3) { setError('Vui lòng nhập lý do ít nhất 3 ký tự.'); return; }
    actionLock.current = true; setBusy(true); setError('');
    try {
      const body = { ...dialog.body, ...(dialog.reasonKey ? { [dialog.reasonKey]: reason.trim() } : {}) };
      await api<unknown>(dialog.path, dialog.method, body);
      setDialog(null); setNotice('Thao tác đã được lưu.'); setRevision((value) => value + 1);
    } catch (cause) { if (!currentToken()) setUser(null); setError(cause instanceof Error ? cause.message : 'Không thể lưu thay đổi.'); }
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
    if (section === 'rooms') return <select aria-label="Lọc tình trạng phòng" value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}><option value="">Mọi tình trạng</option>{['vacant','occupied','reserved','maintenance'].map((value) => <option key={value} value={value}>{statusNames[value]}</option>)}</select>;
    if (section === 'reports') return <select aria-label="Lọc trạng thái báo cáo" value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}><option value="">Mọi trạng thái</option>{['pending','investigating','resolved','dismissed'].map((value) => <option key={value} value={value}>{statusNames[value]}</option>)}</select>;
    return null;
  }, [section, role, disabled, status, accountStatus]);

  if (checkingSession) return <main className="session-check"><span className="spinner" />Đang xác minh phiên đăng nhập…</main>;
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

  return <div className="app-shell">
    <aside className="sidebar">
      <div className="brand"><span className="brand-mark"><Building2 size={22} /></span><span>TroHome<small>ADMIN CONSOLE</small></span></div>
      <p className="nav-caption">QUẢN LÝ NỀN TẢNG</p>
      <nav aria-label="Điều hướng quản trị">
        {(Object.keys(sections) as Section[]).map((key) => {
          const Icon = sections[key].icon;
          const active = key === section;
          const count = key === 'reports' ? Number(summary?.openReports || 0) : key === 'listings' ? Number(summary?.pendingListings || 0) : 0;
          return <button key={key} className={`nav-item ${active ? 'selected' : ''}`} aria-current={active ? 'page' : undefined} onClick={() => chooseSection(key)}><Icon size={18} /><span>{sections[key].title}</span>{count > 0 && <i>{count}</i>}</button>;
        })}
      </nav>
      <div className="sidebar-bottom"><div className="secure-note"><span className="secure-dot" />Kết nối bảo mật<span>Quyền quản trị đã xác minh</span></div><div className="account"><div className="avatar">{user.fullName.trim().slice(0, 1).toLocaleUpperCase('vi')}</div><div className="account-name"><strong>{user.fullName}</strong><span>Quản trị viên</span></div><button className="icon-button" title="Đăng xuất" aria-label="Đăng xuất" onClick={() => void logout()}><LogOut size={18} /></button></div></div>
    </aside>

    <main className="main-content">
      <header className="topbar"><div className="breadcrumb"><span>Admin</span><ChevronRight size={15} /><strong>{current.title}</strong></div><div className="topbar-right"><span className="today">{new Date().toLocaleDateString('vi-VN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</span><button className="refresh-button" onClick={() => setRevision((value) => value + 1)} disabled={loading}><RefreshCw size={16} className={loading ? 'spin' : ''} /> Làm mới</button></div></header>

      <div className="page-heading"><div><p className="eyebrow">TRUNG TÂM ĐIỀU HÀNH</p><h1>{current.title}</h1><p className="page-description">{section === 'dashboard' ? 'Theo dõi tình hình hoạt động trên toàn nền tảng.' : 'Dữ liệu trực tiếp từ hệ thống TroHome.'}</p></div></div>
      {error && <div role="alert" className="error banner"><AlertTriangle size={17} />{error}<button aria-label="Đóng thông báo" onClick={() => setError('')}><X size={16} /></button></div>}
      {notice && <div role="status" className="notice banner"><Check size={17} />{notice}<button aria-label="Đóng thông báo" onClick={() => setNotice('')}><X size={16} /></button></div>}

      {section === 'dashboard' && summary && <>
        <div className="metrics-grid">
          {[
            ['users','Tài khoản toàn hệ thống',Users,'blue'],['landlords','Tài khoản chủ trọ',Building2,'teal'],['tenants','Người thuê',Users,'violet'],
            ['rooms','Tổng số phòng',Home,'blue'],['occupiedRooms','Phòng đang có khách',Home,'teal'],['pendingListings','Tin chờ kiểm duyệt',BadgeCheck,'orange'],['openReports','Báo cáo cần xử lý',ShieldAlert,'rose'],
          ].map(([key,label,Icon,tone]) => { const metricKey = key as string; const MetricIcon = Icon as typeof Users; return <article className="metric-card" key={metricKey}><span className={`metric-icon ${tone as string}`}><MetricIcon size={19} /></span><p>{label as string}</p><strong>{Number(summary[metricKey] ?? 0).toLocaleString('vi-VN')}</strong></article>; })}
        </div>
        <section className="dashboard-lower"><article className="panel task-panel"><div className="panel-heading"><div><h2>Công việc cần xử lý</h2><p>Ưu tiên các mục đang chờ quyết định.</p></div><Clock3 size={18} /></div><button className="task-row" onClick={() => chooseSection('landlords')}><span className="task-symbol teal"><Building2 size={17} /></span><span><strong>Tài khoản chủ trọ</strong><small>Quản lý trạng thái và hồ sơ chủ trọ</small></span><b>{Number(summary.landlords ?? 0)}</b><ChevronRight size={17} /></button><button className="task-row" onClick={() => { chooseSection('listings'); setStatus('PENDING_REVIEW'); }}><span className="task-symbol blue"><BadgeCheck size={17} /></span><span><strong>Tin đăng chờ duyệt</strong><small>Đối chiếu nội dung và thông tin phòng</small></span><b>{Number(summary.pendingListings ?? 0)}</b><ChevronRight size={17} /></button><button className="task-row" onClick={() => chooseSection('reports')}><span className="task-symbol rose"><ShieldAlert size={17} /></span><span><strong>Báo cáo vi phạm</strong><small>Phân loại và cập nhật kết quả xử lý</small></span><b>{Number(summary.openReports ?? 0)}</b><ChevronRight size={17} /></button></article>
          <article className="panel overview-panel"><div className="panel-heading"><div><h2>Quy mô nền tảng</h2><p>Tài sản và hoạt động đang được quản lý.</p></div><Activity size={18} /></div><div className="overview-row"><span>Khu trọ</span><strong>{Number(summary.properties ?? 0).toLocaleString('vi-VN')}</strong></div><div className="overview-row"><span>Tin đang công khai</span><strong>{Number(summary.publishedListings ?? 0).toLocaleString('vi-VN')}</strong></div><div className="overview-row"><span>Hợp đồng đang hiệu lực</span><strong>{Number(summary.activeContracts ?? 0).toLocaleString('vi-VN')}</strong></div><div className="overview-row"><span>Phòng đang có khách</span><strong>{Number(summary.occupiedRooms ?? 0).toLocaleString('vi-VN')}</strong></div><button className="link-button" onClick={() => chooseSection('statistics')}>Xem thống kê chi tiết <ArrowUpRight size={15} /></button></article></section>
      </>}

      {section === 'statistics' && summary && <>
        <div className="metrics-grid stats-grid">{[
          ['users','Người dùng'],['landlords','Chủ trọ được duyệt'],['tenants','Hồ sơ người thuê'],['rooms','Phòng trong hệ thống'],['occupiedRooms','Phòng đang thuê'],['activeContracts','Hợp đồng hiệu lực'],['invoices','Hóa đơn đã tạo'],['openReports','Báo cáo đang mở'],
        ].map(([key,label]) => <article className="metric-card compact" key={key}><p>{label}</p><strong>{Number(summary[key] ?? 0).toLocaleString('vi-VN')}</strong></article>)}</div>
        <article className="panel chart-panel"><div className="panel-heading"><div><h2>Tiền thuê đã ghi nhận</h2><p>Tổng tiền từ hóa đơn đã thu, theo tháng (giờ Việt Nam).</p></div><span className="chart-period">Theo tháng</span></div>{revenue.length === 0 ? <div className="empty-state">Chưa có khoản thu nào được ghi nhận.</div> : <div className="bar-chart">{[...revenue].reverse().map((month) => <div className="bar-column" key={month.month} title={`${month.paidInvoices} hóa đơn · ${formatMoney(month.amount)}`}><span className="bar-value">{formatMoney(month.amount)}</span><div className="bar-track"><div className="bar-fill" style={{ height: `${Math.max(4, Number(month.amount) / maxRevenue * 100)}%` }} /></div><strong>{month.month}</strong><small>{month.paidInvoices} hóa đơn</small></div>)}</div>}<div className="chart-footnote"><ArrowDownRight size={15} /> Thống kê dựa trên hóa đơn đã thanh toán trong cơ sở dữ liệu.</div></article>
      </>}

      {!['dashboard','statistics'].includes(section) && <>
        <div className="list-toolbar"><label className="search-field"><Search size={17} /><input aria-label="Tìm kiếm" value={query} onChange={(event) => { setQuery(event.target.value); setPage(1); }} placeholder={section === 'users' ? 'Tìm theo tên, tài khoản, số điện thoại…' : section === 'tenants' ? 'Tìm tên, số điện thoại, giấy tờ…' : section === 'rooms' ? 'Tìm mã phòng, khu trọ, chủ trọ…' : 'Tìm trong danh sách…'} /></label>{filters}<span className="result-count">{pagination ? `${pagination.total.toLocaleString('vi-VN')} kết quả` : `${rows.length} kết quả`}</span></div>
        {loading ? <div className="loading-state"><span className="spinner" />Đang tải dữ liệu…</div> : rows.length === 0 ? <div className="empty-state panel">Không tìm thấy dữ liệu phù hợp với bộ lọc hiện tại.</div> : <div className="records">{rows.map((row, index) => renderRow(section, row, index, openAction))}</div>}
        {!!pagination && <footer className="pagination"><span>Trang {pagination.page}{maxPage ? ` / ${maxPage}` : ''}</span><div><button className="secondary page-button" disabled={page <= 1 || loading} onClick={() => setPage((value) => Math.max(1, value - 1))}><ChevronLeft size={17} />Trước</button><button className="secondary page-button" disabled={!pagination.hasMore || loading} onClick={() => setPage((value) => value + 1)}>Sau<ChevronRight size={17} /></button></div></footer>}
      </>}
    </main>

    {dialog && <div className="backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) setDialog(null); }}><form className="dialog" role="dialog" aria-modal="true" aria-labelledby="decision-title" onSubmit={(event) => void confirmAction(event)}><button className="dialog-close" type="button" aria-label="Đóng" disabled={busy} onClick={() => setDialog(null)}><X size={18} /></button><span className="dialog-icon"><ShieldAlert size={20} /></span><h2 id="decision-title">{dialog.title}</h2><p className="dialog-description">{dialog.reasonRequired ? 'Lý do sẽ được lưu vào nhật ký quản trị và thông báo liên quan.' : 'Xác nhận thay đổi trạng thái hiển thị của phòng.'}</p>{dialog.reasonRequired && <label>Lý do / ghi chú<textarea value={reason} onChange={(event) => setReason(event.target.value)} minLength={3} maxLength={2000} rows={4} required autoFocus placeholder="Nhập lý do rõ ràng…" /></label>}{error && <p role="alert" className="error">{error}</p>}<div className="actions"><button disabled={busy}>{busy ? 'Đang lưu…' : 'Xác nhận'}</button><button type="button" className="secondary" disabled={busy} onClick={() => setDialog(null)}>Hủy</button></div></form></div>}
  </div>;
}

function renderRow(section: Section, row: Row, index: number, openAction: (title: string, path: string, method: ActionDialog['method'], body: Row, reasonKey?: string, reasonRequired?: boolean) => void) {
  const id = field<string>(row, 'id', field<string>(row, 'userId', String(index)));
  const status = field<string>(row, 'status', '');
  const user = field<Row | null>(row, 'user', null);
  const room = field<Row | null>(row, 'room', null);
  const property = field<Row | null>(room ?? {}, 'property', null);
  const owner = field<Row | null>(property ?? {}, 'owner', null);
  const reportRoom = field<Row | null>(row, 'room', null);
  const reportProperty = field<Row | null>(reportRoom ?? {}, 'property', null);
  const actor = field<Row | null>(row, 'actor', null);

  if (section === 'users') {
    const target = row as unknown as AdminUser;
    return <article className="record user-record" key={id}><div className="record-main"><div className="avatar large">{target.fullName.trim().slice(0,1).toLocaleUpperCase('vi')}</div><div className="record-content"><div className="record-title"><h2>{target.fullName}</h2><Status value={target.disabled ? 'disabled' : 'active'} /></div><div className="detail-grid"><span><b>Tài khoản</b>{target.username}</span><span><b>Vai trò</b>{roleNames[target.role] ?? target.role}</span><span><b>Điện thoại</b>{target.phone || '—'}</span><span><b>Ngày tạo</b>{formatDate(target.createdAt)}</span></div></div></div>{target.role !== 'admin' && <div className="actions"><button className={target.disabled ? '' : 'secondary'} onClick={() => openAction(target.disabled ? 'Mở khóa tài khoản' : 'Khóa tài khoản', `/admin/users/${target.id}`, 'PATCH', { disabled: !target.disabled }, 'reason')}>{target.disabled ? 'Mở khóa' : 'Khóa tài khoản'}</button></div>}</article>;
  }

  if (section === 'tenants') {
    const linkedUser = field<Row | null>(row, 'user', null);
    const links = field<Array<Row>>(row, 'landlordLinks', []);
    const counts = field<Row>(row, '_count', {});
    return <article className="record" key={id}><div className="record-title"><div><p className="eyebrow">HỒ SƠ NGƯỜI THUÊ</p><h2>{field<string>(row, 'fullName', 'Người thuê')}</h2></div><span className={`badge ${linkedUser ? 'status-active' : ''}`}>{linkedUser ? 'Có tài khoản' : 'Chưa có tài khoản'}</span></div><div className="detail-grid"><span><b>Điện thoại</b>{field<string>(row, 'phone', '—')}</span><span><b>Số giấy tờ</b>{field<string>(row, 'idNumber', 'Chưa cung cấp')}</span><span><b>Tài khoản liên kết</b>{field<string>(linkedUser ?? {}, 'username', '—')}</span><span><b>Hợp đồng</b>{String(counts.contracts ?? 0)}</span></div><p className="muted-line">Chủ trọ liên kết: {links.length ? links.map((link) => field<string>(field<Row>(link, 'owner', {}), 'fullName', 'Chủ trọ')).join(' · ') : 'Chưa có'}</p>{field<string>(row, 'note') && <p className="description">Ghi chú: {field<string>(row, 'note')}</p>}</article>;
  }

  if (section === 'landlords') {
    const profileUser = user ?? {};
    const version = Number(row.version);
    return <article className="record" key={id}><div className="record-title"><div><p className="eyebrow">HỒ SƠ CHỦ TRỌ</p><h2>{field<string>(row, 'displayName', field<string>(profileUser, 'fullName', 'Chủ trọ'))}</h2></div><Status value={status} /></div><div className="detail-grid"><span><b>Tài khoản</b>{field<string>(profileUser, 'username', '—')}</span><span><b>Điện thoại</b>{field<string>(profileUser, 'phone', '—')}</span><span><b>Email</b>{field<string>(profileUser, 'email', '—')}</span><span><b>Cập nhật</b>{formatDate(field<string>(row, 'updatedAt'))}</span></div><p className="description">{field<string>(row, 'bio', 'Chưa có giới thiệu.')}</p>{field<string>(row, 'statusReason') && <p className="muted-line">Ghi chú trạng thái: {field<string>(row, 'statusReason')}</p>}{status !== 'APPROVED' && <div className="actions"><button onClick={() => openAction('Kích hoạt / khôi phục tài khoản chủ trọ', `/v1/admin/landlords/${field<string>(row, 'userId')}/status`, 'POST', { status: 'APPROVED', version }, 'reason')}>Kích hoạt / khôi phục</button>{status === 'PENDING' && <button className="secondary" onClick={() => openAction('Đình chỉ tài khoản chủ trọ', `/v1/admin/landlords/${field<string>(row, 'userId')}/status`, 'POST', { status: 'SUSPENDED', version }, 'reason')}>Đình chỉ</button>}</div>}{status === 'APPROVED' && <div className="actions"><button className="secondary" onClick={() => openAction('Đình chỉ chủ trọ', `/v1/admin/landlords/${field<string>(row, 'userId')}/status`, 'POST', { status: 'SUSPENDED', version }, 'reason')}>Đình chỉ</button></div>}</article>;
  }

  if (section === 'listings') {
    const images = field<string[]>(row, 'images', []);
    return <article className="record" key={id}><div className="record-title"><div><p className="eyebrow">{field<string>(property ?? {}, 'name', field<string>(row, 'address', 'Tin đăng'))} · Phòng {field<string>(room ?? {}, 'code', '—')}</p><h2>{field<string>(row, 'title', 'Tin đăng')}</h2></div><Status value={status} /></div><div className="detail-grid"><span><b>Chủ trọ</b>{field<string>(owner ?? {}, 'fullName', '—')} · @{field<string>(owner ?? {}, 'username', '—')}</span><span><b>Địa chỉ</b>{field<string>(row, 'address', '—')}</span><span><b>Giá thuê</b>{formatMoney(row.price)} / tháng</span><span><b>Diện tích</b>{String(row.area ?? '—')} m²</span><span><b>Cập nhật</b>{formatDate(field<string>(row, 'updatedAt'))}</span></div><p className="description">{field<string>(row, 'description', '')}</p>{images.length > 0 && <div className="photos">{images.slice(0,8).map((uri) => <SecureImage uri={uri} key={uri} />)}</div>}{field<string[]>(row, 'amenities', []).length > 0 && <p className="muted-line">{field<string[]>(row, 'amenities', []).join(' · ')}</p>}{field<string>(row, 'decisionNote') && <p className="muted-line">Ghi chú kiểm duyệt: {field<string>(row, 'decisionNote')}</p>}<div className="actions">{status === 'PENDING_REVIEW' && <><button onClick={() => openAction('Duyệt và đăng tin', `/v1/admin/listings/${id}/decision`, 'POST', { status: 'PUBLISHED', version: Number(row.version) }, 'reason')}>Duyệt và đăng</button><button className="secondary" onClick={() => openAction('Từ chối tin đăng', `/v1/admin/listings/${id}/decision`, 'POST', { status: 'REJECTED', version: Number(row.version) }, 'reason')}>Từ chối</button></>}{status === 'PUBLISHED' && <button className="secondary" onClick={() => openAction('Ẩn tin đăng', `/v1/admin/listings/${id}/decision`, 'POST', { status: 'HIDDEN', version: Number(row.version) }, 'reason')}>Ẩn tin</button>}</div></article>;
  }

  if (section === 'rooms') {
    const isListed = Boolean(row.listed);
    return <article className="record" key={id}><div className="record-title"><div><p className="eyebrow">{field<string>(property ?? {}, 'name', 'Khu trọ')}</p><h2>Phòng {field<string>(row, 'code', '—')}</h2></div><div className="badge-stack"><Status value={field<string>(row, 'status')} /><Status value={isListed ? 'PUBLISHED' : 'HIDDEN'} /></div></div><div className="detail-grid"><span><b>Chủ trọ</b>{field<string>(owner ?? {}, 'fullName', '—')} · @{field<string>(owner ?? {}, 'username', '—')}</span><span><b>Địa chỉ</b>{field<string>(property ?? {}, 'address', '—')}</span><span><b>Giá thuê</b>{formatMoney(row.price)} / tháng</span><span><b>Diện tích</b>{String(row.area ?? '—')} m²</span><span><b>Sức chứa</b>{String(row.currentOccupantsCount ?? 0)} / {String(row.maxOccupants ?? 1)} người</span><span><b>Cập nhật</b>{formatDate(field<string>(row, 'updatedAt'))}</span></div>{field<string>(row, 'description') && <p className="description">{field<string>(row, 'description')}</p>}{isListed && <div className="actions"><button className="secondary" onClick={() => openAction('Gỡ phòng khỏi hiển thị', `/admin/rooms/${id}`, 'PATCH', { listed: false }, undefined, false)}>Gỡ hiển thị</button></div>}</article>;
  }

  if (section === 'reports') {
    return <article className="record" key={id}><div className="record-title"><div><p className="eyebrow">BÁO CÁO · {formatDate(field<string>(row, 'createdAt'))}</p><h2>{field<string>(reportRoom ?? {}, 'code', 'Phòng')} · {field<string>(reportProperty ?? {}, 'name', 'Khu trọ')}</h2></div><Status value={status} /></div><div className="detail-grid"><span><b>Người báo cáo</b>{field<string>(field<Row>(row, 'reporter', {}), 'fullName', '—')} · @{field<string>(field<Row>(row, 'reporter', {}), 'username', '—')}</span><span><b>Chủ trọ</b>{field<string>(field<Row>(reportProperty ?? {}, 'owner', {}), 'fullName', '—')}</span></div><p className="description">{field<string>(row, 'reason', 'Không có nội dung.')}</p>{field<string>(row, 'resolutionNote') && <p className="muted-line">Kết quả xử lý: {field<string>(row, 'resolutionNote')}</p>}{!['resolved','dismissed'].includes(status) && <div className="actions">{status === 'pending' && <button className="secondary" onClick={() => openAction('Tiếp nhận báo cáo', `/admin/reports/${id}`, 'PATCH', { status: 'investigating' }, 'resolutionNote')}>Đang xử lý</button>}<button onClick={() => openAction('Đánh dấu đã giải quyết', `/admin/reports/${id}`, 'PATCH', { status: 'resolved' }, 'resolutionNote')}>Đã giải quyết</button><button className="secondary" onClick={() => openAction('Bỏ qua báo cáo', `/admin/reports/${id}`, 'PATCH', { status: 'dismissed' }, 'resolutionNote')}>Bỏ qua</button></div>}</article>;
  }

  if (section === 'audit') {
    return <article className="record audit-record" key={id}><div className="audit-icon"><Activity size={18} /></div><div className="audit-content"><div className="record-title"><div><h2>{field<string>(row, 'action', 'Thao tác Admin')}</h2><p className="muted-line">{field<string>(row, 'entityType', 'Đối tượng')} · {field<string>(row, 'entityId', '—')}</p></div><time>{formatDate(field<string>(row, 'createdAt'))}</time></div><p>Thực hiện bởi <strong>{field<string>(actor ?? {}, 'fullName', 'Admin')} (@{field<string>(actor ?? {}, 'username', '—')})</strong></p>{field<string>(row, 'requestId') && <p className="muted-line">Mã yêu cầu: {field<string>(row, 'requestId')}</p>}<details><summary>Xem chi tiết</summary><pre>{JSON.stringify(row.details ?? {}, null, 2)}</pre></details></div></article>;
  }

  return <article className="record" key={id}><div className="record-title"><h2>{field<string>(row, 'displayName', 'Chủ trọ')}</h2><Status value={status} /></div><p>{field<string>(row, 'bio', 'Chưa có giới thiệu')}</p></article>;
}
