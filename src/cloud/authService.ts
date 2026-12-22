import {
  GoogleAuthProvider,
  getRedirectResult,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User,
} from 'firebase/auth';
import { doc, getDocFromServer, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { FIREBASE_CONFIG } from './config';
import { getFirebase } from './firebase';

/** What the app knows about the signed-in person. Email is never shown publicly. */
export interface CloudUser {
  uid: string;
  displayName: string;
  email: string | null;
  photoURL: string | null;
}

export interface UserProfile {
  publicName: string;
  createdAt: number | null;
}

function toCloudUser(u: User): CloudUser {
  return {
    uid: u.uid,
    displayName: u.displayName || u.email?.split('@')[0] || 'Student',
    email: u.email,
    photoURL: u.photoURL,
  };
}

export function watchAuth(onUser: (u: CloudUser | null) => void, onError: (e: unknown) => void): () => void {
  const { auth } = getFirebase();
  return onAuthStateChanged(auth, (u) => onUser(u ? toCloudUser(u) : null), onError);
}

function provider() {
  const p = new GoogleAuthProvider();
  p.setCustomParameters({ prompt: 'select_account' });
  return p;
}

const REDIRECT_KEY = 'foundy:redirectSignIn';

/**
 * Redirect sign-in keeps working only when the auth helper is served from this
 * site: browsers that block third-party storage (Safari, Chrome, Firefox)
 * otherwise come back signed out without any error.
 */
function sameSiteAuth(): boolean {
  return typeof location !== 'undefined' && FIREBASE_CONFIG?.authDomain === location.host;
}

function rememberRedirect(on: boolean): boolean {
  try {
    const had = sessionStorage.getItem(REDIRECT_KEY) === '1';
    if (on) sessionStorage.setItem(REDIRECT_KEY, '1');
    else sessionStorage.removeItem(REDIRECT_KEY);
    return had;
  } catch {
    return false;
  }
}

/**
 * Google sign-in. A popup is used first because it works on every host
 * (including GitHub Pages). Where popups are not supported at all (some in-app
 * browsers and home-screen apps), fall back to a full redirect. A blocked popup
 * only redirects when that can actually work.
 */
export async function signInWithGoogle(): Promise<void> {
  const { auth } = getFirebase();
  try {
    await signInWithPopup(auth, provider());
  } catch (e) {
    const code = (e as { code?: string }).code ?? '';
    if (code === 'auth/operation-not-supported-in-environment' || (code === 'auth/popup-blocked' && sameSiteAuth())) {
      rememberRedirect(true);
      try {
        await signInWithRedirect(auth, provider());
      } catch (redirectError) {
        rememberRedirect(false);
        throw redirectError;
      }
      return;
    }
    throw e;
  }
}

/** Surface errors from a redirect sign-in that completed on page load. */
export async function completeRedirect(): Promise<void> {
  const { auth } = getFirebase();
  // Cleared before waiting, so a failed result cannot show a stale error on the next visit.
  const expected = rememberRedirect(false);
  const result = await getRedirectResult(auth);
  if (expected && !result?.user && !auth.currentUser) {
    throw Object.assign(new Error('Redirect sign-in did not complete.'), { code: 'foundy/redirect-incomplete' });
  }
}

export async function signOutCloud(): Promise<void> {
  await signOut(getFirebase().auth);
}

/** A friendly message for an auth error, or null if it needs no message (user cancelled). */
export function authErrorMessage(e: unknown): string | null {
  const code = (e as { code?: string })?.code ?? '';
  switch (code) {
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
    case 'auth/user-cancelled':
      return null;
    case 'auth/popup-blocked':
      return 'Your browser blocked the sign-in window. Allow pop-ups for this site, then press Sign in again.';
    case 'auth/web-storage-unsupported':
      return 'This browser is blocking the storage sign-in needs. Turn off private browsing or allow site data, then try again.';
    case 'foundy/redirect-incomplete':
      return 'Sign-in did not finish. Allow pop-ups for this site, or open it in your main browser, and try again.';
    case 'auth/network-request-failed':
      return 'No connection. Check your internet and try again — your flashcards are still available offline.';
    case 'auth/unauthorized-domain':
      return 'Sign-in is not enabled for this web address yet. The site owner needs to add it to the authorized domains in Firebase.';
    case 'auth/operation-not-allowed':
      return 'Google sign-in is not enabled for this project yet.';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a moment and try again.';
    case 'auth/user-disabled':
      return 'This account has been disabled.';
    case 'auth/internal-error':
      return 'Sign-in failed. If you use a content blocker or strict privacy mode, allow this site and try again.';
    default:
      if (code.startsWith('auth/')) return `Sign-in failed. Please try again. (${code})`;
      return e instanceof Error ? e.message : 'Sign-in failed. Please try again.';
  }
}

/* ------------------------------- profile ---------------------------------- */

export function cleanPublicName(name: string): string {
  return name.replace(/\s+/g, ' ').trim().slice(0, 40);
}

/** Create the profile on first sign-in; returns the stored profile. */
export async function ensureProfile(user: CloudUser): Promise<UserProfile> {
  const { firestore } = getFirebase();
  const ref = doc(firestore, 'users', user.uid);
  const snap = await getDocFromServer(ref);
  if (snap.exists()) {
    const d = snap.data();
    void updateDoc(ref, { lastLoginAt: serverTimestamp() }).catch(() => undefined);
    return { publicName: typeof d.publicName === 'string' && d.publicName ? d.publicName : cleanPublicName(user.displayName), createdAt: d.createdAt?.toMillis?.() ?? null };
  }
  const publicName = cleanPublicName(user.displayName) || 'Student';
  await setDoc(ref, { publicName, createdAt: serverTimestamp(), lastLoginAt: serverTimestamp() });
  return { publicName, createdAt: Date.now() };
}

export async function updatePublicName(uid: string, name: string): Promise<string> {
  const clean = cleanPublicName(name);
  if (clean.length < 2) throw new Error('Choose a name with at least 2 characters.');
  const { firestore } = getFirebase();
  await setDoc(doc(firestore, 'users', uid), { publicName: clean }, { merge: true });
  return clean;
}
