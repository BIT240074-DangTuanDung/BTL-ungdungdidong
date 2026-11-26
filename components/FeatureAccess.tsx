import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { backendUrl, request } from '@/lib/backend';
import type { BackendFeatures } from '@/lib/features';

const FeaturesContext = createContext<BackendFeatures | undefined>(undefined);

export function FeatureAccess({ children }: { children: ReactNode }) {
  const [features, setFeatures] = useState<BackendFeatures>();
  useEffect(() => {
    if (!backendUrl) return;
    let active = true;
    let running = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const load = async (allowRetry = true) => {
      if (!active || running) return;
      clearTimeout(retry);
      running = true;
      try {
        const value = await request<{ features?: BackendFeatures }>('/health');
        if (active) setFeatures(value?.features);
      } catch {
        if (active && allowRetry) retry = setTimeout(() => void load(false), 1500);
      }
      finally { running = false; }
    };
    void load();
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') void load(); });
    return () => { active = false; clearTimeout(retry); subscription.remove(); };
  }, []);
  return <FeaturesContext.Provider value={features}>{children}</FeaturesContext.Provider>;
}

export const useBackendFeatures = () => useContext(FeaturesContext);
