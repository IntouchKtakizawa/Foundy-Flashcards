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
  const [attempt, setAttempt] = useState(0);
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
      .catch((e) => {
        if (cancelled) return;
        engine?.stop();
        engine = null;
        engineRef.current = null;
        console.warn('Sync could not start', e);
        setStatus({ ...DISABLED, phase: 'error', error: 'Sync could not start. Your work is saved on this device. Check your connection and retry.' });
        window.addEventListener('online', restart, { once: true });
      });
    const restart = () => setAttempt((a) => a + 1);
    return () => {
      cancelled = true;
      window.removeEventListener('online', restart);
      engine?.stop();
      engineRef.current = null;
    };
  }, [active, uid, attempt]);

  const syncNow = useCallback(async () => {
    // No engine means it never started: try again from the beginning.
    if (engineRef.current) await engineRef.current.syncNow();
    else setAttempt((a) => a + 1);
  }, []);

  const value = useMemo(() => ({ status, active, syncNow }), [status, active, syncNow]);
  return <SyncContext.Provider value={value}>{children}</SyncContext.Provider>;
}

export function useSync(): SyncApi {
  return useContext(SyncContext);
}
