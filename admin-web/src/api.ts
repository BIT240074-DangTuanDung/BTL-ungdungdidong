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
export type Pagination = { page: number; limit: number; total: number; hasMore: boolean };
export type Page<T> = { data: T[]; pagination?: Pagination };
type Envelope<T> = { data: T; pagination?: Pagination; error?: { message?: string } };

let accessToken = typeof sessionStorage === 'undefined' ? '' : sessionStorage.getItem(ACCESS_KEY) || '';
let refreshToken = typeof sessionStorage === 'undefined' ? '' : sessionStorage.getItem(REFRESH_KEY) || '';
let refreshInFlight: Promise<void> | undefined;

export function setSession(session: Session) {
  accessToken = session.token;
  refreshToken = session.refreshToken || '';
  sessionStorage.setItem(ACCESS_KEY, accessToken);
  if (refreshToken) sessionStorage.setItem(REFRESH_KEY, refreshToken);
  else sessionStorage.removeItem(REFRESH_KEY);
}

export function clearSession() {
  accessToken = '';
  refreshToken = '';
  sessionStorage.removeItem(ACCESS_KEY);
  sessionStorage.removeItem(REFRESH_KEY);
}

async function perform<T>(path: string, method: string, body?: unknown, retried = false): Promise<Envelope<T>> {
  const response = await fetch(`${API_BASE}${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });

  if (response.status === 401 && refreshToken && !retried && path !== '/auth/refresh' && !path.includes('login')) {
    if (!refreshInFlight) {
      refreshInFlight = (async () => {
        try {
          const refreshed = await perform<Session>('/auth/refresh', 'POST', { refreshToken }, true);
          setSession(refreshed.data);
        } catch (error) {
          clearSession();
          throw error;
        } finally {
          refreshInFlight = undefined;
        }
      })();
    }
    await refreshInFlight;
    return perform<T>(path, method, body, true);
  }

  if (response.status === 204) return { data: undefined as T };
  const result = await response.json() as Envelope<T>;
  if (!response.ok) {
    if (response.status === 401) clearSession();
    throw new Error(result.error?.message || 'Không thể xử lý yêu cầu.');
  }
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
  try {
    await perform<null>('/auth/logout', 'POST', refreshToken ? { refreshToken } : {});
  } finally {
    clearSession();
  }
}
