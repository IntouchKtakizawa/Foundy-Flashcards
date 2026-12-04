import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { db, getActiveAccount } from '@/db/database';
import type { SyncEngine } from '@/sync/engine';
import type { SyncStatus } from '@/sync/types';
import { useAuth } from './auth';

export interface SyncApi {
  status: SyncStatus;
  /** True when this workspace syncs with the cloud (signed in). */
  active: boolean;
  syncNow: () => Promise<void>;
}

const DISABLED: SyncStatus = { phase: 'disabled', pending: 0, lastSyncedAt: null, error: null, initialLoad: false };

const SyncContext = createContext<SyncApi>({ status: DISABLED, active: false, syncNow: async () => undefined });

/**
 * Runs the sync engine for the active account workspace. Mounted inside the
 * workspace boundary, so switching accounts tears the old engine down and
 * starts a fresh one against the new database.
 */
export function SyncProvider({ children }: { children: ReactNode }) {
  const { user, status: authStatus } = useAuth();
  const [status, setStatus] = useState<SyncStatus>(DISABLED);
  const engineRef = useRef<SyncEngine | null>(null);
  const uid = authStatus === 'signedIn' ? user?.uid ?? null : null;
  const active = !!uid && db.syncEnabled && getActiveAccount() === uid;

  useEffect(() => {
    if (!active || !uid) {
      setStatus(DISABLED);
      return;
    }
    let cancelled = false;
    let engine: SyncEngine | null = null;
    setStatus({ ...DISABLED, phase: 'idle', initialLoad: true });
    import('@/cloud/syncService')
      .then(({ createCloudSync }) => {
        if (cancelled) return;
        engine = createCloudSync(db, uid, (s) => !cancelled && setStatus(s));
        engineRef.current = engine;
        return engine.start();
      })
      .catch((e) => !cancelled && setStatus({ ...DISABLED, phase: 'error', error: e instanceof Error ? e.message : 'Sync could not start.' }));
    return () => {
      cancelled = true;
      engine?.stop();
      engineRef.current = null;
    };
  }, [active, uid]);

  const syncNow = useCallback(async () => {
    await engineRef.current?.syncNow();
  }, []);

  const value = useMemo(() => ({ status, active, syncNow }), [status, active, syncNow]);
  return <SyncContext.Provider value={value}>{children}</SyncContext.Provider>;
}

export function useSync(): SyncApi {
  return useContext(SyncContext);
}
