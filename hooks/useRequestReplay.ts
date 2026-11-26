import { useEffect, useState } from 'react';
import { checkReplay, clearExpiredReplay, readPendingReplay, replayStorageName, submitReplay, type ReplayOperation } from '@/lib/request-replay';

export function useRequestReplay(actorId: string | undefined, operation: ReplayOperation, enabled: boolean | undefined) {
  const name = replayStorageName(actorId, operation);
  const [saved, setSaved] = useState<{ name: string; key: string | null; unavailable?: boolean }>();
  const [expired, setExpired] = useState<{ name: string; key: string }>();
  useEffect(() => {
    if (!name) return;
    let active = true;
    void readPendingReplay(name).then(key => {
      if (active) setSaved({ name, key });
    }).catch(() => {
      if (active) setSaved({ name, key: null, unavailable: true });
    });
    return () => { active = false; };
  }, [name]);

  async function submit<T>(send: (key?: string) => Promise<T>, confirmedRejection?: (cause: unknown) => boolean) {
    if (!name) return send();
    try { return await submitReplay(name, enabled, send, confirmedRejection); }
    finally { await sync(); }
  }

  async function sync() {
    if (!name) return;
    try { setSaved({ name, key: await readPendingReplay(name) }); }
    catch { setSaved({ name, key: null, unavailable: true }); }
  }

  async function check(onCompleted?: (resourceId: string) => Promise<void>) {
    if (!name) return null;
    try {
      const key = await readPendingReplay(name);
      const result = await checkReplay(name, operation, onCompleted);
      setExpired(key && result && !result.completed && result.expired ? { name, key } : undefined);
      return result;
    }
    finally { await sync(); }
  }

  async function clearExpired() {
    if (!name) return;
    try { await clearExpiredReplay(name, operation); setExpired(undefined); }
    finally { await sync(); }
  }

  return { pending: !!name && saved?.name === name && !!saved.key,
    expired: !!expired && expired.name === name && expired.key === saved?.key,
    unavailable: !!name && saved?.name === name && !!saved.unavailable, submit, check, clearExpired };
}
