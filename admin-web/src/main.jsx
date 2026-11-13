import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './style.css';

const BASE = import.meta.env.VITE_API_URL || '/api';
let token;
let refreshToken;
let refreshPromise;
async function api(path, method = 'GET', body, retried = false) {
  const response = await fetch(BASE + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (
    response.status === 401 &&
    refreshToken &&
    !retried &&
    !path.includes('login') &&
    path !== '/auth/refresh'
  ) {
    if (!refreshPromise)
      refreshPromise = api('/auth/refresh', 'POST', { refreshToken }, true)
        .then((session) => {
          token = session.token;
          refreshToken = session.refreshToken;
        })
        .finally(() => {
          refreshPromise = undefined;
        });
    await refreshPromise;
    return api(path, method, body, true);
  }
  if (response.status === 204) return null;
  const result = await response.json();
  if (!response.ok)
    throw new Error(result.error?.message || 'Không thể xử lý yêu cầu.');
  return result.data;
}
const sections = {
  dashboard: ['Tổng quan', '/v1/admin/dashboard'],
  users: ['Tài khoản', '/admin/users'],
  landlords: ['Chủ trọ', '/v1/admin/landlords'],
  listings: ['Tin đăng', '/v1/admin/listings'],
  reports: ['Báo cáo vi phạm', '/admin/reports'],
  reviews: ['Đánh giá', '/admin/reviews'],
  statistics: ['Doanh thu toàn hệ thống', '/v1/admin/statistics'],
  audit: ['Nhật ký quản trị', '/v1/admin/audit-logs'],
};
const labels = {
  PENDING: 'Chờ duyệt',
  APPROVED: 'Đang hoạt động',
  REJECTED: 'Từ chối',
  SUSPENDED: 'Đình chỉ',
  DRAFT: 'Bản nháp',
  PENDING_REVIEW: 'Chờ duyệt',
  PUBLISHED: 'Đang đăng',
  HIDDEN: 'Đã ẩn',
  EXPIRED: 'Hết hạn',
  pending: 'Chờ xử lý',
  approved: 'Đã duyệt',
  rejected: 'Từ chối',
  investigating: 'Đang điều tra',
  resolved: 'Đã giải quyết',
  dismissed: 'Bỏ qua',
};
const metrics = {
  users: 'Tài khoản',
  landlords: 'Tài khoản chủ trọ',
  properties: 'Khu trọ',
  rooms: 'Phòng',
  publishedListings: 'Tin công khai',
  pendingListings: 'Tin chờ duyệt',
  openReports: 'Báo cáo cần xử lý',
};
function ListingPhoto({ uri }) {
  const [source, setSource] = useState('');
  useEffect(() => {
    if (!uri.startsWith('/api/')) return;
    let active = true,
      blobUrl;
    void fetch(BASE.replace(/\/api$/, '') + uri, {
      headers: token ? { Authorization: 'Bearer ' + token } : {},
    })
      .then(async (response) => {
        if (!response.ok) throw new Error('Không tải được ảnh');
        const blob = await response.blob();
        if (active) {
          blobUrl = URL.createObjectURL(blob);
          setSource(blobUrl);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
      if (blobUrl) URL.revokeObjectURL(blobUrl);
    };
  }, [uri]);
  const src = uri.startsWith('/api/') ? source : uri;
  return src ? (
    <img src={src} alt="Ảnh tin đăng" loading="lazy" />
  ) : (
    <span>Ảnh chưa tải được</span>
  );
}
function App() {
  const [user, setUser] = useState(null),
    [section, setSection] = useState('dashboard'),
    [page, setPage] = useState(1),
    [rows, setRows] = useState(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(false),
    [revision, setRevision] = useState(0),
    [filter, setFilter] = useState(''),
    [dialog, setDialog] = useState(null),
    [reason, setReason] = useState(''),
    [notice, setNotice] = useState('');
  const lock = useRef(false);
  useEffect(() => {
    if (!user) return;
    let active = true;
    void api(
      sections[section][1] +
        (section === 'dashboard'
          ? ''
          : `?page=${page}&limit=20${section === 'listings' && filter ? '&status=' + filter : ''}`),
    )
      .then((value) => {
        if (active) {
          setRows(value);
          setError('');
        }
      })
      .catch((e) => {
        if (active) setError(e.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [user, section, page, filter, revision]);
  async function login(event) {
    event.preventDefault();
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    const form = new FormData(event.currentTarget);
    try {
      const session = await api('/auth/admin-login', 'POST', {
        username: form.get('username'),
        password: form.get('password'),
      });
      token = session.token;
      refreshToken = session.refreshToken;
      const me = await api('/auth/me');
      if (me.role !== 'admin') {
        await api('/auth/logout', 'POST');
        token = undefined;
        throw new Error('Tài khoản không có quyền quản trị.');
      }
      setUser(me);
    } catch (e) {
      token = undefined;
      setError(e.message);
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }
  async function logout() {
    try {
      await api('/auth/logout', 'POST', refreshToken ? { refreshToken } : {});
    } finally {
      token = undefined;
      refreshToken = undefined;
      setUser(null);
      setRows(null);
      setDialog(null);
    }
  }
  function action(title, path, method, body) {
    setReason('');
    setDialog({ title, path, method, body });
  }
  async function confirm(event) {
    event.preventDefault();
    if (lock.current || !dialog) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try {
      const body = { ...dialog.body };
      if (dialog.path.includes('/decision') || dialog.path.includes('/status'))
        body.reason = reason;
      else if (dialog.path.includes('/reports/')) body.resolutionNote = reason;
      else if (dialog.path.includes('/reviews/'))
        body.moderationReason = reason;
      else body.reason = reason;
      await api(dialog.path, dialog.method, body);
      setDialog(null);
      setNotice('Đã lưu quyết định.');
      setRevision((value) => value + 1);
    } catch (e) {
      setError(e.message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  if (!user)
    return (
      <main className="login">
        <div className="brand">
          ThuêTrọ <span>QUẢN TRỊ</span>
        </div>
        <form onSubmit={login}>
          <h1>Đăng nhập quản trị</h1>
          <p>Quản lý cộng đồng chủ trọ và chất lượng tin đăng.</p>
          <label>
            Tài khoản
            <input name="username" autoComplete="username" required />
          </label>
          <label>
            Mật khẩu
            <input
              name="password"
              type="password"
              autoComplete="current-password"
              required
            />
          </label>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          <button disabled={busy}>
            {busy ? 'Đang đăng nhập…' : 'Đăng nhập'}
          </button>
        </form>
      </main>
    );
  return (
    <div className="shell">
      <aside>
        <div className="brand">
          ThuêTrọ <span>QUẢN TRỊ</span>
        </div>
        <nav>
          {Object.entries(sections).map(([key, [title]]) => (
            <button
              key={key}
              className={section === key ? 'selected' : ''}
              onClick={() => {
                setSection(key);
                setPage(1);
                setRows(null);
                setFilter('');
                setNotice('');
              }}
            >
              {title}
            </button>
          ))}
        </nav>
        <div className="account">
          {user.fullName}
          <button
            onClick={() => void logout().catch((e) => setError(e.message))}
          >
            Đăng xuất
          </button>
        </div>
      </aside>
      <main>
        <header>
          <div>
            <p className="eyebrow">NỀN TẢNG QUẢN LÝ & CHO THUÊ</p>
            <h1>{sections[section][0]}</h1>
          </div>
          <button
            className="secondary"
            onClick={() => setRevision((v) => v + 1)}
            disabled={loading}
          >
            Làm mới
          </button>
        </header>
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        {notice && (
          <p role="status" className="notice">
            {notice}
          </p>
        )}
        {section === 'listings' && (
          <label className="filter">
            Trạng thái
            <select
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value);
                setPage(1);
              }}
            >
              {[
                '',
                'DRAFT',
                'PENDING_REVIEW',
                'PUBLISHED',
                'REJECTED',
                'HIDDEN',
                'EXPIRED',
              ].map((value) => (
                <option key={value} value={value}>
                  {labels[value] || 'Tất cả'}
                </option>
              ))}
            </select>
          </label>
        )}
        {loading && <p role="status">Đang tải dữ liệu…</p>}
        {section === 'dashboard' && rows && (
          <>
            <div className="metrics">
              {Object.entries(metrics).map(([key, label]) => (
                <article key={key}>
                  <p>{label}</p>
                  <strong>{rows[key] ?? '—'}</strong>
                </article>
              ))}
            </div>
            <section className="intro">
              <h2>Công việc cần xử lý</h2>
              <p>Quản lý tài khoản chủ trọ và kiểm duyệt tin đăng, báo cáo trên hệ thống.</p>
              <button
                onClick={() => {
                  setSection('listings');
                  setFilter('PENDING_REVIEW');
                  setRows(null);
                }}
              >
                Xem tin chờ duyệt
              </button>
            </section>
          </>
        )}
        {section !== 'dashboard' && Array.isArray(rows) && (
          <>
            <div className="records">
              {rows.map((item) => (
                <article
                  className="record"
                  key={item.id || item.userId || item.month}
                >
                  <div className="record-title">
                    <h2>
                      {item.title ||
                        item.displayName ||
                        item.fullName ||
                        item.user?.fullName ||
                        item.room?.code ||
                        item.action ||
                        item.month}
                    </h2>
                    {item.status && (
                      <span className={'badge status-' + item.status}>
                        {labels[item.status] || item.status}
                      </span>
                    )}
                  </div>
                  {section === 'users' && (
                    <>
                      <p>
                        {item.username} · {item.role} ·{' '}
                        {item.disabled ? 'Đã khóa' : 'Hoạt động'}
                      </p>
                      <p>{item.phone}</p>
                      {item.role !== 'admin' && (
                        <button
                          className="secondary"
                          onClick={() =>
                            action(
                              item.disabled
                                ? 'Mở khóa tài khoản'
                                : 'Khóa tài khoản',
                              '/admin/users/' + item.id,
                              'PATCH',
                              { disabled: !item.disabled },
                            )
                          }
                        >
                          {item.disabled ? 'Mở khóa' : 'Khóa tài khoản'}
                        </button>
                      )}
                    </>
                  )}
                  {section === 'landlords' && (
                    <>
                      <p>{item.bio || 'Chưa có giới thiệu'}</p>
                      <p>{item.statusReason}</p>
                      <div className="actions">
                        {item.status !== 'APPROVED' && (
                          <button
                            onClick={() =>
                              action(
                                'Kích hoạt / mở lại tài khoản chủ trọ',
                                '/v1/admin/landlords/' +
                                  item.userId +
                                  '/status',
                                'POST',
                                { status: 'APPROVED', version: item.version },
                              )
                            }
                          >
                            Kích hoạt / mở lại tài khoản
                          </button>
                        )}
                        {item.status === 'APPROVED' && (
                          <button
                            className="secondary"
                            onClick={() =>
                              action(
                                'Đình chỉ chủ trọ',
                                '/v1/admin/landlords/' +
                                  item.userId +
                                  '/status',
                                'POST',
                                { status: 'SUSPENDED', version: item.version },
                              )
                            }
                          >
                            Đình chỉ
                          </button>
                        )}
                      </div>
                    </>
                  )}
                  {section === 'listings' && (
                    <>
                      <p>{item.address}</p>
                      <p className="price">
                        {Number(item.price).toLocaleString('vi-VN')} đ/tháng ·{' '}
                        {item.area} m²
                      </p>
                      <p className="description">{item.description}</p>
                      <div className="photos">
                        {item.images.map((uri) => (
                          <ListingPhoto key={uri} uri={uri} />
                        ))}
                      </div>
                      <p>{item.amenities.join(' · ')}</p>
                      {item.decisionNote && <p>Lý do: {item.decisionNote}</p>}
                      <div className="actions">
                        {(item.status === 'PENDING_REVIEW'
                          ? ['PUBLISHED', 'REJECTED']
                          : item.status === 'PUBLISHED'
                            ? ['HIDDEN']
                            : []
                        ).map((status) => (
                          <button
                            key={status}
                            className={
                              status === 'PUBLISHED' ? '' : 'secondary'
                            }
                            onClick={() =>
                              action(
                                labels[status] + ' tin đăng',
                                '/v1/admin/listings/' + item.id + '/decision',
                                'POST',
                                { status, version: item.version },
                              )
                            }
                          >
                            {status === 'PUBLISHED'
                              ? 'Duyệt và đăng'
                              : labels[status]}
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                  {section === 'reports' && (
                    <>
                      <p>{item.reason}</p>
                      <p>Người báo cáo: {item.reporter?.fullName}</p>
                      {item.resolutionNote && <p>{item.resolutionNote}</p>}
                      {!['resolved', 'dismissed'].includes(item.status) && (
                        <div className="actions">
                          {['investigating', 'resolved', 'dismissed'].map(
                            (status) => (
                              <button
                                className="secondary"
                                key={status}
                                onClick={() =>
                                  action(
                                    labels[status],
                                    '/admin/reports/' + item.id,
                                    'PATCH',
                                    { status },
                                  )
                                }
                              >
                                {labels[status]}
                              </button>
                            ),
                          )}
                        </div>
                      )}
                    </>
                  )}
                  {section === 'reviews' && (
                    <>
                      <p>
                        {item.rating}/5 · {item.tenant?.fullName}
                      </p>
                      <p>{item.comment}</p>
                      <button
                        className="secondary"
                        onClick={() =>
                          action(
                            item.hiddenAt ? 'Hiện lại đánh giá' : 'Ẩn đánh giá',
                            '/admin/reviews/' + item.id,
                            'PATCH',
                            { hidden: !item.hiddenAt },
                          )
                        }
                      >
                        {item.hiddenAt ? 'Hiện lại' : 'Ẩn đánh giá'}
                      </button>
                    </>
                  )}
                  {section === 'statistics' && (
                    <>
                      <p className="price">
                        {Number(item.amount).toLocaleString('vi-VN')} đ
                      </p>
                      <p>{item.paidInvoices} hóa đơn đã thu trong tháng</p>
                    </>
                  )}
                  {section === 'audit' && (
                    <>
                      <p>
                        {item.entityType} · {item.entityId}
                      </p>
                      <p>
                        {new Date(item.createdAt).toLocaleString('vi-VN')} ·
                        Người thao tác: {item.actorId}
                      </p>
                      <pre>{JSON.stringify(item.details, null, 2)}</pre>
                    </>
                  )}
                </article>
              ))}
            </div>
            {rows.length === 0 && !loading && (
              <p>Không có kết quả trong mục này.</p>
            )}
            {section !== 'statistics' && (
              <footer>
                <button
                  className="secondary"
                  disabled={page === 1 || loading}
                  onClick={() => setPage((p) => p - 1)}
                >
                  Trang trước
                </button>
                <span>Trang {page}</span>
                <button
                  className="secondary"
                  disabled={rows.length < 20 || loading}
                  onClick={() => setPage((p) => p + 1)}
                >
                  Trang sau
                </button>
              </footer>
            )}
          </>
        )}
      </main>
      {dialog && (
        <div className="backdrop">
          <form
            className="dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="decision-title"
            onSubmit={confirm}
          >
            <h2 id="decision-title">{dialog.title}</h2>
            <label>
              Lý do quyết định
              <textarea
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                minLength={3}
                maxLength={2000}
                required
                autoFocus
              />
            </label>
            {error && (
              <p role="alert" className="error">
                {error}
              </p>
            )}
            <div className="actions">
              <button disabled={busy}>{busy ? 'Đang lưu…' : 'Xác nhận'}</button>
              <button
                type="button"
                className="secondary"
                disabled={busy}
                onClick={() => setDialog(null)}
              >
                Hủy
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
createRoot(document.getElementById('root')).render(<App />);
