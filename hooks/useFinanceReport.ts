import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { backendUrl, request } from '@/lib/backend';
import { paymentMonth } from '@/lib/business';

export type FinanceSummary = { issued: string; received: string; expenses?: string; net?: string; outstanding: string; overdue: string; pending: string };

export function currentFinanceMonth() {
  return paymentMonth(new Date().toISOString())!;
}

export function useFinanceReport<T>(path: string, accountId: string | undefined) {
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{ key: string; data?: T; error?: string }>();
  const key = JSON.stringify([accountId, path, revision]);

  useFocusEffect(useCallback(() => {
    if (!accountId || !backendUrl) return;
    let active = true;
    void request<T>(path).then(data => {
      if (active) setResult({ key, data });
    }).catch((error: unknown) => {
      if (active) setResult({ key, error: error instanceof Error ? error.message : 'Chưa tải được báo cáo. Vui lòng thử lại.' });
    });
    return () => { active = false; };
  }, [accountId, key, path]));

  const current = result?.key === key ? result : undefined;
  return { data: current?.data, error: current?.error, loading: !!accountId && !!backendUrl && !current,
    reload: () => setRevision(previous => previous + 1) };
}
