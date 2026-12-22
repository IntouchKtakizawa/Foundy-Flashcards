import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { CLOUD_ENABLED } from '@/cloud/config';
import type { CloudUser, UserProfile } from '@/cloud/authService';
import { deleteAccountCache, getActiveAccount, switchWorkspace } from '@/db/database';

export type AuthStatus = 'disabled' | 'loading' | 'signedOut' | 'signedIn';

export interface AuthApi {
  /** False when this build has no Firebase project configured. */
  cloudEnabled: boolean;
  status: AuthStatus;
  user: CloudUser | null;
  profile: UserProfile | null;
  error: string | null;
  signingIn: boolean;
  signIn: () => Promise<void>;
  /** Sign out. Unless kept, the account's cached data is removed from this device. */
  signOut: (opts: { keepOfflineCopy: boolean }) => Promise<void>;
  setPublicName: (name: string) => Promise<void>;
  clearError: () => void;
}

const AuthContext = createContext<AuthApi | null>(null);

const USER_CACHE_KEY = 'foundy:accountUser';

function readCachedUser(): CloudUser | null {
  try {
    const raw = localStorage.getItem(USER_CACHE_KEY);
    const u = raw ? (JSON.parse(raw) as CloudUser) : null;
    return u && u.uid === getActiveAccount() ? u : null;
  } catch {
    return null;
  }
}

function writeCachedUser(u: CloudUser | null) {
  try {
    if (u) localStorage.setItem(USER_CACHE_KEY, JSON.stringify({ uid: u.uid, displayName: u.displayName, photoURL: u.photoURL, email: null }));
    else localStorage.removeItem(USER_CACHE_KEY);
  } catch {
    /* storage unavailable */
  }
}

const loadService = () => import('@/cloud/authService');

/**
 * Google account state. Lives outside the per-account workspace boundary so
 * it survives the remount that happens when the active database switches.
 *
 * Offline start-up: the last account's workspace is opened from localStorage
 * before Firebase loads (see initWorkspace), and the cached name/photo are
 * shown immediately, so a signed-in student can study with no connection.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const cached = CLOUD_ENABLED ? readCachedUser() : null;
  const [status, setStatus] = useState<AuthStatus>(CLOUD_ENABLED ? (cached ? 'signedIn' : 'loading') : 'disabled');
  const [user, setUser] = useState<CloudUser | null>(cached);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [signingIn, setSigningIn] = useState(false);

  useEffect(() => {
    if (!CLOUD_ENABLED) return;
    let unsub: (() => void) | null = null;
    let cancelled = false;
    loadService()
      .then((svc) => {
        if (cancelled) return;
        svc.completeRedirect().catch((e) => {
          const msg = svc.authErrorMessage(e);
          if (msg) setError(msg);
        });
        unsub = svc.watchAuth(
          async (u) => {
            if (u) {
              writeCachedUser(u);
              if (getActiveAccount() !== u.uid) await switchWorkspace(u.uid);
              setUser(u);
              setStatus('signedIn');
              svc.ensureProfile(u).then(setProfile, () => undefined);
            } else {
              // Signed out (here or because the session ended). The account's
              // cache is kept: it may hold changes that have not synced yet.
              if (getActiveAccount()) await switchWorkspace(null);
              writeCachedUser(null);
              setUser(null);
              setProfile(null);
              setStatus('signedOut');
            }
          },
          (e) => setError(svc.authErrorMessage(e)),
        );
      })
      .catch(() => {
        // The SDK chunk could not load (offline before it was ever cached).
        if (!cancelled) setStatus((s) => (s === 'loading' ? 'signedOut' : s));
      });
    return () => {
      cancelled = true;
      unsub?.();
    };
  }, []);

  const signIn = useCallback(async () => {
    setError(null);
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setError('You are offline. Connect to the internet to sign in — your flashcards still work without it.');
      return;
    }
    setSigningIn(true);
    try {
      const svc = await loadService();
      try {
        await svc.signInWithGoogle();
      } catch (e) {
        const msg = svc.authErrorMessage(e);
        if (msg) setError(msg);
      }
    } catch {
      setError('Could not load sign-in. Check your connection and try again.');
    } finally {
      setSigningIn(false);
    }
  }, []);

  const signOut = useCallback(async ({ keepOfflineCopy }: { keepOfflineCopy: boolean }) => {
    const uid = getActiveAccount();
    const svc = await loadService();
    // Leave the account workspace first so nothing can write to it any more.
    await switchWorkspace(null);
    writeCachedUser(null);
    setUser(null);
    setProfile(null);
    setStatus('signedOut');
    await svc.signOutCloud();
    if (uid && !keepOfflineCopy) await deleteAccountCache(uid);
  }, []);

  const setPublicName = useCallback(
    async (name: string) => {
      if (!user) return;
      const svc = await loadService();
      const publicName = await svc.updatePublicName(user.uid, name);
      setProfile((p) => ({ createdAt: p?.createdAt ?? null, publicName }));
    },
    [user],
  );

  const value = useMemo<AuthApi>(
    () => ({ cloudEnabled: CLOUD_ENABLED, status, user, profile, error, signingIn, signIn, signOut, setPublicName, clearError: () => setError(null) }),
    [status, user, profile, error, signingIn, signIn, signOut, setPublicName],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthApi {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
