import type { AppData, User, Room, Contract, Invoice, Viewing } from './types';
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import Constants from 'expo-constants';

const configuredUrl = process.env.EXPO_PUBLIC_API_URL?.replace(/\/$/, '');
function localApiUrl() {
 const hostUri = Constants.expoConfig?.hostUri;
 let hostname: string | undefined;
 if (Platform.OS === 'web' && typeof location !== 'undefined') hostname = location.hostname;
 else if (hostUri) {
  try {
   const normalizedHostUri = /^[a-z][a-z\d+.-]*:\/\//i.test(hostUri) ? hostUri : `http://${hostUri}`;
   const resolvedHost = new URL(normalizedHostUri).hostname;
   if (resolvedHost && !/^(exp\.host|u\.expo\.dev)$/i.test(resolvedHost)) hostname = resolvedHost;
  } catch {
   // Show the network-specific connection guidance below instead of crashing app startup.
  }
 }
 return `http://${hostname || 'localhost'}:3001/api`;
}
export const backendUrl = configuredUrl === 'local' ? localApiUrl() : configuredUrl;
const SESSION_KEY = 'hethongquanlytro.session-v1';
let token: string | undefined;
let refreshToken: string | undefined;
let persistSession = false;
let refreshing: Promise<void> | undefined;
let sessionEpoch = 0;
export class BackendError extends Error {
 constructor(message:string, readonly status:number) { super(message); this.name='BackendError'; }
}
export async function restoreSession(): Promise<boolean> {
 if (Platform.OS === 'web') return false;
 const epoch = sessionEpoch;
 try {
  const saved = await SecureStore.getItemAsync(SESSION_KEY);
  if (epoch !== sessionEpoch) return false;
  if (saved?.startsWith('{')) { const parsed = JSON.parse(saved); token = parsed.token; refreshToken = parsed.refreshToken; }
  else token = saved ?? undefined;
  persistSession = !!token;
  return !!token;
 }
 catch { token = undefined; return false; }
}
export async function clearSession() {
 sessionEpoch++;
 refreshing = undefined;
 token = undefined;
 refreshToken = undefined; persistSession = false;
 if (Platform.OS !== 'web') await SecureStore.deleteItemAsync(SESSION_KEY).catch(() => undefined);
}
export async function request<T>(path: string, method = 'GET', body?: unknown, retried = false): Promise<T> {
 if (!backendUrl) throw new Error('Chưa cấu hình địa chỉ máy chủ.');
 const epoch = sessionEpoch;
 const accessAtStart = token;
 const controller = new AbortController();
 const timeout = setTimeout(() => controller.abort(), 15000);
 try {
 const payload = path === '/auth/logout' && refreshToken ? { refreshToken } : body;
 const response = await fetch(backendUrl + path, {method, signal:controller.signal, headers:{'Content-Type':'application/json', ...(token?{Authorization:'Bearer '+token}:{})}, ...(payload!==undefined?{body:JSON.stringify(payload)}:{})});
 if (epoch !== sessionEpoch) throw new BackendError('Tài khoản đã thay đổi. Vui lòng thử lại.', 401);
 if (response.status === 401 && refreshToken && !retried && !['/auth/login','/auth/refresh'].includes(path)) {
  if (token !== accessAtStart) return request<T>(path,method,body,true);
  if (!refreshing) refreshing = (async () => {
    const session = await request<{token:string;refreshToken:string}>('/auth/refresh','POST',{refreshToken},true);
    if (epoch !== sessionEpoch) throw new BackendError('Phiên đã kết thúc.', 401);
    token = session.token; refreshToken = session.refreshToken;
    if (persistSession && Platform.OS !== 'web') await SecureStore.setItemAsync(SESSION_KEY, JSON.stringify(session));
  })().finally(() => { if (epoch === sessionEpoch) refreshing = undefined; });
  await refreshing;
  if (epoch !== sessionEpoch) throw new BackendError('Phiên đã kết thúc.', 401);
  return request<T>(path,method,body,true);
 }
 if(response.status===204)return undefined as T;
 const json=await response.json();
 if(!response.ok) {
  const issues = Array.isArray(json.error?.fields) ? json.error.fields
   .filter((item: unknown): item is { path?: string; message?: string } => !!item && typeof item === 'object')
   .map((item: { path?: string; message?: string }) => [item.path, item.message].filter(Boolean).join(': '))
   .filter(Boolean) : [];
  const detail = issues.length ? `\n${issues.join('\n')}` : '';
  throw new BackendError(response.status===401 && path==='/auth/login'?'Thông tin đăng nhập không chính xác.':response.status===401?'Phiên đăng nhập không hợp lệ. Vui lòng đăng nhập lại.':`${json.error?.message??'Không thể xử lý yêu cầu.'}${detail}`, response.status);
 }
 return json.data as T;
 } catch (error) {
  if (error instanceof Error && error.name === 'AbortError') {
   throw new Error('Máy chủ mất quá nhiều thời gian để phản hồi. Hãy kiểm tra Backend và kết nối mạng rồi thử lại.');
  }
  if (error instanceof Error && /fetch failed|network request failed|could not connect|failed to fetch/i.test(error.message)) {
   throw new Error(configuredUrl === 'local'
    ? 'Không kết nối được Backend ở mạng hiện tại. Hãy để điện thoại và máy tính cùng Wi‑Fi; sau khi đổi Wi‑Fi, dừng Expo bằng Ctrl+C, chạy npm start rồi quét mã QR mới. Giữ PostgreSQL đang chạy.'
    : 'Không kết nối được Backend. Kiểm tra địa chỉ máy chủ và kết nối mạng rồi thử lại.');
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
   if (persist) await SecureStore.setItemAsync(SESSION_KEY, session.refreshToken ? JSON.stringify(session) : session.token);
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
 for(let page=1;page<=1000;page++){
 const items=await request<T[]>(path+'?limit=100&page='+page);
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
export async function loadPublic():Promise<AppData> {
 const [properties,rooms]=await Promise.all([
  process.env.EXPO_PUBLIC_MARKETPLACE_ENABLED === 'true' ? request<AppData['properties']>('/public/properties?limit=100') : list<AppData['properties'][number]>('/public/properties'),
  process.env.EXPO_PUBLIC_MARKETPLACE_ENABLED === 'true' ? request<Room[]>('/public/rooms?limit=20') : list<Room>('/public/rooms'),
 ]);
 return {properties,rooms:rooms.map(roomNumbers),tenants:[],contracts:[],invoices:[],inquiries:[],repairRequests:[],viewings:[],isPremiumUser:false};
}
export async function loadRemote(user:User):Promise<{data:AppData;user:User}> {
 if (user.role === 'admin') {
 if (process.env.EXPO_PUBLIC_MARKETPLACE_ENABLED === 'true') return { user, data: { properties: [], rooms: [], contracts: [], invoices: [], tenants: [], inquiries: [], repairRequests: [], viewings: [], isPremiumUser: false } };
 const [properties, rooms, contracts, invoices] = await Promise.all([list<AppData['properties'][number]>('/admin/properties'), list<Room>('/admin/rooms'), list<Contract>('/admin/contracts'), list<Invoice>('/admin/invoices')]);
 return {user, data:{properties, rooms:rooms.map(roomNumbers), contracts:contracts.map(c=>({...numbers(c,['monthlyRent','deposit']),deposit:0})), invoices:invoices.map(i=>numbers(i,['rent','electricityRate','waterRate','electricityOld','electricityNew','waterOld','waterNew','other'])), tenants:[], inquiries:[], repairRequests:[], viewings:[], isPremiumUser:false}};
 }
 const [properties,rooms,contracts,invoices,inquiries,repairRequests,tenants,favorites,viewings]=await Promise.all([
 list<AppData['properties'][number]>('/properties'), list<Room>('/rooms'),list<Contract>('/contracts'),
 list<Invoice>('/invoices'),list<AppData['inquiries'][number]>('/inquiries'),list<AppData['repairRequests'][number]>('/repairs'),
 user.role==='host'?list<AppData['tenants'][number]>('/tenants'):Promise.resolve([]),
 list<{roomId:string}>('/favorites'),list<Viewing>('/viewings')]);
 const missing=[...new Set(contracts.map(c=>c.roomId))].filter(id=>!rooms.some(r=>r.id===id));
 rooms.push(...await Promise.all(missing.map(id=>request<Room>('/rooms/'+id))));
 return {user:{...user,favorites:favorites.map(f=>f.roomId)},data:{properties,rooms:rooms.map(roomNumbers),
 contracts:contracts.map(c=>({...numbers(c,['monthlyRent','deposit']),deposit:0})),
 invoices:invoices.map(i=>numbers(i,['rent','electricityRate','waterRate','electricityOld','electricityNew','waterOld','waterNew','other'])),
 inquiries,repairRequests,tenants,viewings,isPremiumUser:false}};
}

// Credentials are attached only to our own managed media, never external URLs.
export function roomImageSource(uri:string) {
 if (uri.startsWith('/api/media/') && backendUrl) return {uri:backendUrl.replace(/\/api$/, '')+uri, headers:token?{Authorization:'Bearer '+token}:undefined};
 return {uri};
}
