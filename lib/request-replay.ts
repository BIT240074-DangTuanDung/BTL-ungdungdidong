import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { backendUrl, captureSessionGuard, request } from './backend';

export type ReplayOperation = 'property.create' | 'campaign.create';
type ReplayOutcome = { completed: false; expired?: boolean } | { completed: true; resourceId: string };
const uuid7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const store = Platform.OS === 'web' ? {
  getItemAsync: async (name: string) => window.localStorage.getItem(name),
  setItemAsync: async (name: string, value: string) => { window.localStorage.setItem(name, value); },
  deleteItemAsync: async (name: string) => { window.localStorage.removeItem(name); },
} : SecureStore;

export function replayStorageName(actorId: string | undefined, operation: ReplayOperation) {
  if (!actorId || !backendUrl || !/^[0-9a-f-]{36}$/i.test(actorId)) return undefined;
  const origin = Array.from(backendUrl, char => char.charCodeAt(0).toString(16).padStart(4, '0')).join('');
  return ['trohome.replay.v1', origin, actorId, operation].join('.');
}

export async function readPendingReplay(name: string) {
  const key = await store.getItemAsync(name);
  if (key && !uuid7.test(key)) throw new Error('Không đọc được mã thao tác đang lưu. Hãy đối chiếu danh sách trên máy chủ.');
  return key;
}

export async function submitReplay<T>(name: string, enabled: boolean | undefined, send: (key?: string) => Promise<T>,
  confirmedRejection?: (cause: unknown) => boolean) {
  const guard = captureSessionGuard();
  let key = await readPendingReplay(name);
  const supported = enabled ?? ((await request<{ features?: { requestReplay?: boolean } }>('/health')).features?.requestReplay === true);
  if (!supported) {
    if (key) throw new Error('Có thao tác chưa rõ kết quả. Máy chủ cần hỗ trợ đối chiếu trước khi bạn gửi lại.');
    guard();
    return send();
  }
  const firstAttempt = !key;
  if (!key) {
    guard();
    const issued = await request<{ key: string }>('/v1/request-replays/key');
    if (!uuid7.test(issued.key)) throw new Error('Máy chủ chưa trả mã thao tác hợp lệ.');
    guard();
    key = issued.key;
    await store.setItemAsync(name, key);
  }
  guard();
  let result: T;
  try {
    result = await send(key);
  } catch (cause) {
    // A rejection of a retry cannot establish the outcome of its earlier request.
    if (firstAttempt && confirmedRejection?.(cause)) await clearPendingReplay(name, key).catch(() => undefined);
    throw cause;
  }
  await clearPendingReplay(name, key).catch(() => undefined);
  return result;
}

async function clearPendingReplay(name: string, observedKey: string) {
  if (await readPendingReplay(name) === observedKey) await store.deleteItemAsync(name);
}

export async function checkReplay(name: string, operation: ReplayOperation, onCompleted?: (resourceId: string) => Promise<void>) {
  const guard = captureSessionGuard();
  const key = await readPendingReplay(name);
  if (!key) return null;
  guard();
  const result = await request<ReplayOutcome>(`/v1/request-replays/${operation}/${key}`);
  guard();
  if (result.completed) {
    await onCompleted?.(result.resourceId);
    guard();
    await clearPendingReplay(name, key);
  }
  return result;
}

export async function clearExpiredReplay(name: string, operation: ReplayOperation) {
  const guard = captureSessionGuard();
  const key = await readPendingReplay(name);
  if (!key) return;
  guard();
  const result = await request<ReplayOutcome>(`/v1/request-replays/${operation}/${key}`);
  guard();
  if (result.completed) throw new Error('Máy chủ đã xác nhận lưu. Hãy kiểm tra và tải lại danh sách.');
  if (!result.expired) throw new Error('Mã thao tác vẫn còn hiệu lực. Hãy kiểm tra kết quả trước khi gửi lại.');
  await clearPendingReplay(name, key);
}
