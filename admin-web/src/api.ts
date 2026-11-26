import { apiFeedback } from '../../lib/presentation';

const API_BASE = (import.meta.env.VITE_API_URL || '/api').replace(/\/$/, '');
const ACCESS_KEY = 'trohome.admin.access';
const REFRESH_KEY = 'trohome.admin.refresh';

export type Session = { token: string; expiresIn: number; refreshToken?: string };
export type AdminUser = {
  id: string;
  username: string;
  role: 'admin' | 'host' | 'tenant' | 'viewer';
  fullName: string;
  phone: string;
  email?: string | null;
  disabled: boolean;
  createdAt: string;
  tenantId?: string | null;
};
export type AccountActionTarget = Pick<AdminUser, 'id' | 'username' | 'role' | 'fullName' | 'email' | 'disabled'>;
export type Pagination = { page: number; limit: number; total: number; hasMore: boolean };
export type Page<T> = { data: T[]; pagination?: Pagination };
type Envelope<T> = { data: T; pagination?: Pagination; error?: { code?: string; message?: string } };

export class AdminApiError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

let accessToken = typeof sessionStorage === 'undefined' ? '' : sessionStorage.getItem(ACCESS_KEY) || '';
let refreshToken = typeof sessionStorage === 'undefined' ? '' : sessionStorage.getItem(REFRESH_KEY) || '';
let refreshInFlight: Promise<void> | undefined;
let sessionEpoch = 0;

export function setSession(session: Session) {
  sessionEpoch++;
  refreshInFlight = undefined;
  storeSession(session);
}

function storeSession(session: Session) {
  accessToken = session.token;
  refreshToken = session.refreshToken || '';
  sessionStorage.setItem(ACCESS_KEY, accessToken);
  if (refreshToken) sessionStorage.setItem(REFRESH_KEY, refreshToken);
  else sessionStorage.removeItem(REFRESH_KEY);
}

export function clearSession() {
  sessionEpoch++;
  refreshInFlight = undefined;
  accessToken = '';
  refreshToken = '';
  sessionStorage.removeItem(ACCESS_KEY);
  sessionStorage.removeItem(REFRESH_KEY);
}

async function perform<T>(path: string, method: string, body?: unknown, retried = false): Promise<Envelope<T>> {
  const epoch = sessionEpoch;
  const access = accessToken;
  const read = method === 'GET' || method === 'HEAD';
  const sessionRequest = path.startsWith('/auth/');
  const response = await fetch(`${API_BASE}${path}`, {
    method,
    signal: AbortSignal.timeout(15000),
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(access ? { Authorization: `Bearer ${access}` } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }).catch(() => {
    throw new AdminApiError(read || sessionRequest ? 'Không thể kết nối máy chủ. Vui lòng kiểm tra mạng và thử lại.'
      : 'Mất kết nối hoặc máy chủ phản hồi quá lâu. Hãy tải lại để kiểm tra kết quả trước khi gửi lại.', 0);
  });
  if (epoch !== sessionEpoch) throw new AdminApiError('Phiên đăng nhập đã thay đổi. Vui lòng tải lại.', 401);

  if (response.status === 401 && refreshToken && !retried && path !== '/auth/refresh' && !path.includes('login')) {
    if (access === accessToken && !refreshInFlight) {
      refreshInFlight = (async () => {
        try {
          const refreshed = await perform<Session>('/auth/refresh', 'POST', { refreshToken }, true);
          if (epoch === sessionEpoch) storeSession(refreshed.data);
        } catch (error) {
          if (epoch === sessionEpoch && error instanceof AdminApiError && error.status === 401) clearSession();
          throw error;
        } finally {
          if (epoch === sessionEpoch) refreshInFlight = undefined;
        }
      })();
    }
    await refreshInFlight;
    if (epoch !== sessionEpoch) throw new AdminApiError('Phiên đăng nhập đã thay đổi. Vui lòng tải lại.', 401);
    if (!read && path !== '/auth/logout') {
      throw new AdminApiError('Phiên đăng nhập vừa được cập nhật. Hãy kiểm tra trạng thái trước khi gửi lại thao tác.', 409);
    }
    const retryBody = path === '/auth/logout' ? { refreshToken } : body;
    return perform<T>(path, method, retryBody, true);
  }

  if (response.status === 204) return { data: undefined as T };
  const result = await response.json().catch(() => null) as Envelope<T> | null;
  if (epoch !== sessionEpoch) throw new AdminApiError('Phiên đăng nhập đã thay đổi. Vui lòng tải lại.', 401);
  if (!response.ok) {
    if (response.status === 401) clearSession();
    throw new AdminApiError(response.status === 401 && path === '/auth/admin-login'
      ? 'Tên đăng nhập hoặc mật khẩu không đúng.' : apiFeedback(response.status, result?.error?.message), response.status, result?.error?.code);
  }
  if (!result) throw new AdminApiError('Phản hồi từ máy chủ không hợp lệ. Vui lòng thử lại.', response.status);
  return result;
}

export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  return (await perform<T>(path, method, body)).data;
}

export async function apiPage<T>(path: string): Promise<Page<T>> {
  const result = await perform<T[]>(path, 'GET');
  return { data: result.data, pagination: result.pagination };
}

export function apiUrl(path: string) {
  return `${API_BASE}${path}`;
}

export function currentToken() {
  return accessToken;
}

export async function endSession() {
  const epoch = sessionEpoch;
  await refreshInFlight?.catch(() => undefined);
  if (epoch !== sessionEpoch) return;
  const access = accessToken, refresh = refreshToken;
  clearSession();
  if (!access && !refresh) return;
  const response = await fetch(API_BASE + '/auth/logout', {
    method: 'POST', signal: AbortSignal.timeout(15000),
    headers: { 'Content-Type': 'application/json', ...(access ? { Authorization: 'Bearer ' + access } : {}) },
    body: JSON.stringify(refresh ? { refreshToken: refresh } : {}),
  });
  if (!response.ok && response.status !== 401) throw new AdminApiError('Chưa thể thu hồi phiên trên máy chủ.', response.status);
}
