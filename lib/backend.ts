import type { AppData, User, Room, Contract, Invoice, Viewing } from './types';
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import Constants from 'expo-constants';
import { apiFeedback } from './presentation';
import type { BackendFeatures } from './features';

const configuredUrl = process.env.EXPO_PUBLIC_API_URL?.replace(/\/$/, '');
export const appEnvironment = process.env.EXPO_PUBLIC_TROHOME_ENVIRONMENT;
export const appBuild = process.env.EXPO_PUBLIC_TROHOME_BUILD;
function localApiUrl() {
 const hostUri = Constants.expoConfig?.hostUri;
 let hostname: string | undefined;
 if (Platform.OS === 'web' && typeof location !== 'undefined') hostname = location.hostname;
 else if (hostUri) {
  try {
   const normalizedHostUri = /^[a-z][a-z\d+.-]*:\/\//i.test(hostUri) ? hostUri : `http://${hostUri}`;
   const resolvedHost = new URL(normalizedHostUri).hostname;
   if (resolvedHost && !/(^|\.)(exp\.host|exp\.direct|u\.expo\.dev)$/i.test(resolvedHost)) hostname = resolvedHost;
  } catch {
   // Show the network-specific connection guidance below instead of crashing app startup.
  }
 }
 if (Platform.OS === 'android' && (!hostname || ['localhost','127.0.0.1','[::1]'].includes(hostname))) {
   hostname = '10.0.2.2';
 }
 return `http://${hostname || 'localhost'}:3001/api`;
}
const explicitUrl = configuredUrl !== 'local' ? configuredUrl : undefined;
export const configurationError = appEnvironment && !explicitUrl
 ? 'Bản này cần địa chỉ API cố định. Hãy mở lại đúng bản TroHome.'
 : null;
export const backendUrl = appEnvironment ? explicitUrl : configuredUrl === 'local' ? localApiUrl() : configuredUrl;
const SESSION_KEY = 'hethongquanlytro.session-v1';
let token: string | undefined;
let refreshToken: string | undefined;
let persistSession = false;
let refreshing: Promise<void> | undefined;
let sessionEpoch = 0;
export class BackendError extends Error {
 constructor(message:string, readonly status:number, readonly diagnostics?: string, readonly code?: string) { super(message); this.name='BackendError'; }
}
export class WriteOutcomeUnknownError extends Error {
 constructor(message: string) { super(message); this.name = 'WriteOutcomeUnknownError'; }
}
export function captureSessionGuard() {
 const epoch = sessionEpoch;
 return () => {
  if (epoch !== sessionEpoch) throw new BackendError('Tài khoản đã thay đổi. Vui lòng thử lại.', 401);
 };
}
function saveSession(session: { token: string; refreshToken?: string }) {
 return SecureStore.setItemAsync(SESSION_KEY, JSON.stringify({ ...session, apiUrl: backendUrl }));
}
export async function restoreSession(): Promise<boolean> {
 if (Platform.OS === 'web') return false;
 const epoch = sessionEpoch;
 const saved = await SecureStore.getItemAsync(SESSION_KEY);
 if (epoch !== sessionEpoch || !saved) return false;
 try {
  const session = JSON.parse(saved);
  if (session?.apiUrl !== backendUrl || typeof session.token !== 'string' || !session.token) return false;
  token = session.token;
  refreshToken = typeof session.refreshToken === 'string' ? session.refreshToken : undefined;
  persistSession = true;
  return true;
 }
 catch { return false; }
}
export async function loadSavedUser(): Promise<User | null> {
 if (!await restoreSession()) return null;
 try {
  return await request<User>('/auth/me');
 } catch (error) {
  if (!(error instanceof BackendError) || error.status !== 401) throw error;
  await clearSession();
  return null;
 }
}
export async function clearSession() {
 sessionEpoch++;
 refreshing = undefined;
 token = undefined;
 refreshToken = undefined; persistSession = false;
 if (Platform.OS !== 'web') await SecureStore.deleteItemAsync(SESSION_KEY).catch(() => undefined);
}
export async function logoutRemote() {
 const epoch = sessionEpoch;
 await refreshing?.catch(() => undefined);
 if (epoch !== sessionEpoch) return;
 const access = token, refresh = refreshToken;
 await clearSession();
 if (!backendUrl || (!access && !refresh)) return;
 if (appEnvironment === 'qa' || appEnvironment === 'main') await ensureBackendEnvironment(appEnvironment);
 const controller = new AbortController();
 const timeout = setTimeout(() => controller.abort(), 15000);
 try {
  await fetch(backendUrl + '/auth/logout', {
   method: 'POST', signal: controller.signal,
   headers: { 'Content-Type': 'application/json', ...(access ? { Authorization: 'Bearer ' + access } : {}) },
   body: JSON.stringify(refresh ? { refreshToken: refresh } : {}),
  });
 } finally {clearTimeout(timeout);}
}
type ApiEnvelope<T> = { data: T; pagination?: { hasMore: boolean; nextCursor?: string | null } };

export async function request<T>(path: string, method = 'GET', body?: unknown, retried = false): Promise<T> {
 return (await requestEnvelope<T>(path, method, body, retried)).data;
}

export function requestPage<T>(path: string) {
 return requestEnvelope<T[]>(path);
}

export async function requestWithReplayKey<T>(path: string, body: unknown, key: string) {
 return (await requestEnvelope<T>(path, 'POST', body, false, key)).data;
}

export type BackendHealth = {
  apiRevision?: string;
  environment?: 'qa' | 'main';
  build?: string;
  features?: BackendFeatures;
};

let environmentCheck: Promise<void> | undefined;
function ensureBackendEnvironment(expected: 'qa' | 'main') {
  return environmentCheck ??= request<BackendHealth>('/health').then(health => {
    if (health.environment !== expected) {
      throw new Error(expected === 'qa' ? 'Địa chỉ API không thuộc QA. Hãy mở đúng bản TroHome QA.'
        : 'Địa chỉ API không thuộc bản chính. Hãy mở đúng bản TroHome dùng hằng ngày.');
    }
  }).catch(error => {
    environmentCheck = undefined;
    throw error;
  });
}

async function requestEnvelope<T>(path: string, method = 'GET', body?: unknown, retried = false, key?: string): Promise<ApiEnvelope<T>> {
 if (!backendUrl) throw new Error('Chưa cấu hình địa chỉ máy chủ.');
 const epoch = sessionEpoch;
 const accessAtStart = token;
 const publicHealth = method === 'GET' && path === '/health';
 if (!publicHealth && (appEnvironment === 'qa' || appEnvironment === 'main')) await ensureBackendEnvironment(appEnvironment);
 if (!publicHealth && epoch !== sessionEpoch) throw new BackendError('Tài khoản đã thay đổi. Vui lòng thử lại.', 401);
 const controller = new AbortController();
 const timeout = setTimeout(() => controller.abort(), 15000);
 try {
 const payload = path === '/auth/logout' && refreshToken ? { refreshToken } : body;
 const response = await fetch(backendUrl + path, {method, signal:controller.signal, headers:{
  'Content-Type':'application/json', ...(token && !publicHealth ? {Authorization:'Bearer '+token} : {}),
  ...(key ? { 'Idempotency-Key': key } : {}),
 }, ...(payload!==undefined?{body:JSON.stringify(payload)}:{})});
 if (!publicHealth && epoch !== sessionEpoch) throw new BackendError('Tài khoản đã thay đổi. Vui lòng thử lại.', 401);
 if (!publicHealth && response.status === 401 && refreshToken && !retried && !['/auth/login','/auth/refresh'].includes(path)) {
  const replay = () => {
    if (method === 'GET' || method === 'HEAD') return requestEnvelope<T>(path,method,body,true);
    throw new BackendError('Phiên đăng nhập vừa được cập nhật. Kiểm tra trạng thái hiện tại trước khi gửi lại thao tác.', 409);
  };
  if (token !== accessAtStart) return replay();
  if (!refreshing) refreshing = (async () => {
    const session = await request<{token:string;refreshToken:string}>('/auth/refresh','POST',{refreshToken},true);
    if (epoch !== sessionEpoch) throw new BackendError('Phiên đã kết thúc.', 401);
    token = session.token; refreshToken = session.refreshToken;
    if (persistSession && Platform.OS !== 'web') await saveSession(session);
  })().finally(() => { if (epoch === sessionEpoch) refreshing = undefined; });
  await refreshing;
  if (epoch !== sessionEpoch) throw new BackendError('Phiên đã kết thúc.', 401);
  return replay();
 }
 if(response.status===204)return { data: undefined as T };
 if (response.status >= 500 && response.status !== 503) throw new BackendError(apiFeedback(response.status, ''), response.status);
 if (response.status === 401 && path === '/auth/login') throw new BackendError('Tên đăng nhập hoặc mật khẩu không đúng.', 401);
 const json=await response.json().catch(() => { throw new BackendError(response.status >= 500 ? apiFeedback(response.status, '') : 'Phản hồi từ máy chủ không hợp lệ.', response.status); });
 if (response.status === 503 && json?.error?.code === 'EMAIL_NOT_CONFIGURED') {
  throw new BackendError('Máy chủ chưa cấu hình gửi email. Vui lòng liên hệ quản trị viên.', 503);
 }
 if(!response.ok) {
  const issues = Array.isArray(json?.error?.fields) ? json.error.fields
   .filter((item: unknown): item is { path?: string; message?: string } => !!item && typeof item === 'object')
   .map((item: { path?: string; message?: string }) => [item.path, item.message].filter(Boolean).join(': '))
   .filter(Boolean) : [];
  const message: unknown = json?.error?.message;
  const diagnostics = [typeof message === 'string' ? message : '', ...issues].filter(Boolean).join('\n');
  throw new BackendError(response.status === 401 ? 'Phiên đăng nhập không hợp lệ. Vui lòng đăng nhập lại.' :
    apiFeedback(response.status, message), response.status, diagnostics, typeof json?.error?.code === 'string' ? json.error.code : undefined);
 }
 return json as ApiEnvelope<T>;
 } catch (error) {
  const read = method === 'GET' || method === 'HEAD';
  const sessionRequest = path === '/auth/login' || path === '/auth/refresh';
  if (error instanceof Error && error.name === 'AbortError') {
   if (read || sessionRequest) throw new Error('Máy chủ phản hồi quá lâu. Vui lòng kiểm tra kết nối mạng và thử lại.');
   throw new WriteOutcomeUnknownError('Máy chủ phản hồi quá lâu. Chưa xác định thao tác đã được lưu hay chưa. Hãy tải lại dữ liệu để kiểm tra trước khi gửi lại.');
  }
  if (error instanceof Error && /fetch failed|network request failed|could not connect|failed to fetch/i.test(error.message)) {
   if (read || sessionRequest) throw new Error('Không thể kết nối máy chủ. Vui lòng kiểm tra mạng.');
   throw new WriteOutcomeUnknownError('Mất kết nối với máy chủ. Hãy tải lại dữ liệu để kiểm tra thao tác đã được lưu hay chưa trước khi gửi lại.');
  }
  throw error;
 } finally {clearTimeout(timeout);}
}
export async function loginRemote(username:string,password:string,rememberSession=false) {
 sessionEpoch++;
 token = undefined; refreshToken = undefined; refreshing = undefined;
 const persist = rememberSession && Platform.OS !== 'web';
 const session=await request<{token:string;refreshToken?:string}>('/auth/login','POST',{username,password,rememberMe:persist});
 token=session.token;
 refreshToken=session.refreshToken; persistSession=persist;
 try {
  const user=await request<User>('/auth/me');
  if (Platform.OS !== 'web') {
   if (persist) await saveSession(session);
   else await SecureStore.deleteItemAsync(SESSION_KEY);
  }
  return user;
 } catch(e) {
  await request('/auth/logout','POST').catch(()=>undefined);
  await clearSession();
  throw e;
 }
}
export async function list<T>(path:string):Promise<T[]> {
 const result:T[]=[];
 const separator = path.includes('?') ? '&' : '?';
 for(let page=1;page<=1000;page++){
 const items=await request<T[]>(path+separator+'limit=100&page='+page);
 result.push(...items);if(items.length<100)return result;
 }
 throw new Error('Dữ liệu vượt giới hạn tải. Vui lòng lọc lại.');
}
function numbers<T>(item:T, keys:string[]):T {
 const result={...item} as Record<string,unknown>;
 for(const key of keys)if(result[key]!=null)result[key]=Number(result[key]);
 return result as T;
}
export const roomNumbers=(r:Room)=>({...numbers(r,['area','price','deposit','electricityRate','waterRate']),deposit:0});
export const invoiceNumbers = (invoice: Invoice) => numbers(invoice,
 ['rent', 'electricityRate', 'waterRate', 'electricityOld', 'electricityNew', 'waterOld', 'waterNew', 'other']);
export async function loadPublic():Promise<AppData> {
 const [properties,rooms]=await Promise.all([
  process.env.EXPO_PUBLIC_MARKETPLACE_ENABLED === 'true' ? request<AppData['properties']>('/public/properties?limit=100') : list<AppData['properties'][number]>('/public/properties'),
  process.env.EXPO_PUBLIC_MARKETPLACE_ENABLED === 'true' ? request<Room[]>('/public/rooms?limit=20') : list<Room>('/public/rooms'),
 ]);
 return {properties,rooms:rooms.map(roomNumbers),tenants:[],contracts:[],invoices:[],inquiries:[],repairRequests:[],viewings:[],isPremiumUser:false};
}
export async function loadRemote(user:User, onPartialLoad?: () => void):Promise<{data:AppData;user:User}> {
 // Only session bootstrap opts in to partial data. Explicit refreshes still surface errors.
 let incomplete = false;
 async function readPart<T>(operation: Promise<T[]>): Promise<T[]> {
  try { return await operation; }
  catch (error) {
   if (!onPartialLoad || (error instanceof BackendError && error.status === 401)) throw error;
   incomplete = true;
   return [];
  }
 }
 function readList<T>(path: string) { return readPart(list<T>(path)); }
 if (user.role === 'admin') {
 if (process.env.EXPO_PUBLIC_MARKETPLACE_ENABLED === 'true') return { user, data: { properties: [], rooms: [], contracts: [], invoices: [], tenants: [], inquiries: [], repairRequests: [], viewings: [], isPremiumUser: false } };
 const [properties, rooms, contracts, invoices] = await Promise.all([readList<AppData['properties'][number]>('/admin/properties'), readList<Room>('/admin/rooms'), readList<Contract>('/admin/contracts'), readList<Invoice>('/admin/invoices')]);
 if (incomplete) onPartialLoad?.();
 return {user, data:{properties, rooms:rooms.map(roomNumbers), contracts:contracts.map(c=>({...numbers(c,['monthlyRent','deposit']),deposit:0})), invoices:invoices.map(invoiceNumbers), tenants:[], inquiries:[], repairRequests:[], viewings:[], isPremiumUser:false}};
 }
 const [properties,rooms,contracts,invoices,inquiries,repairRequests,tenants,favorites,viewings]=await Promise.all([
 readList<AppData['properties'][number]>('/properties'), readList<Room>('/rooms'),readList<Contract>('/contracts'),
 readList<Invoice>('/invoices'),readList<AppData['inquiries'][number]>('/inquiries'),readList<AppData['repairRequests'][number]>('/repairs'),
 user.role==='host'?readList<AppData['tenants'][number]>('/tenants'):Promise.resolve([]),
 readList<{roomId:string}>('/favorites'),readList<Viewing>('/viewings')]);
 const missing=[...new Set(contracts.map(c=>c.roomId))].filter(id=>!rooms.some(r=>r.id===id));
 const extraRooms = await Promise.all(missing.map(id => readPart(request<Room>('/rooms/' + id).then(room => [room]))));
 rooms.push(...extraRooms.flat());
 if (incomplete) onPartialLoad?.();
 return {user:{...user,favorites:favorites.map(f=>f.roomId)},data:{properties,rooms:rooms.map(roomNumbers),
 contracts:contracts.map(c=>({...numbers(c,['monthlyRent','deposit']),deposit:0})),
 invoices:invoices.map(invoiceNumbers),
 inquiries,repairRequests,tenants,viewings,isPremiumUser:false}};
}

// Credentials are attached only to our own managed media, never external URLs.
export function roomImageSource(uri:string) {
 if (uri.startsWith('/api/media/') && backendUrl) return {uri:backendUrl.replace(/\/api$/, '')+uri, headers:token?{Authorization:'Bearer '+token}:undefined};
 return {uri};
}
