/**
 * Cloud (Firebase) configuration.
 *
 * Everything cloud-related is optional. When the VITE_FIREBASE_* variables are
 * not set at build time the app behaves exactly like the original local-only
 * Foundy Flashcards: no Firebase code is downloaded, nothing leaves the device.
 *
 * The Firebase web config is not a secret (it identifies the project; access is
 * enforced by Security Rules), but it is still read from the environment so
 * forks and self-hosters can point the app at their own project.
 */

export interface FirebaseWebConfig {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId: string;
}

function env(name: string): string {
  const v = (import.meta.env as Record<string, string | undefined>)[name];
  return typeof v === 'string' ? v.trim() : '';
}

export const FIREBASE_CONFIG: FirebaseWebConfig | null = (() => {
  const apiKey = env('VITE_FIREBASE_API_KEY');
  const authDomain = env('VITE_FIREBASE_AUTH_DOMAIN');
  const projectId = env('VITE_FIREBASE_PROJECT_ID');
  const appId = env('VITE_FIREBASE_APP_ID');
  if (!apiKey || !authDomain || !projectId || !appId) return null;
  return {
    apiKey,
    authDomain,
    projectId,
    appId,
    storageBucket: env('VITE_FIREBASE_STORAGE_BUCKET') || undefined,
    messagingSenderId: env('VITE_FIREBASE_MESSAGING_SENDER_ID') || undefined,
  };
})();

/** Largest inline image kept in a Firestore document when Storage is not configured. */
export const MAX_INLINE_IMAGE_CHARS = 300_000;

/** True when the build has a Firebase project configured. */
export const CLOUD_ENABLED = FIREBASE_CONFIG !== null;

/** True when card images can be stored in Firebase Storage. */
export const STORAGE_ENABLED = !!FIREBASE_CONFIG?.storageBucket;

/** Connect to the local Firebase Emulator Suite (development and tests). */
export const USE_EMULATORS = env('VITE_FIREBASE_USE_EMULATORS') === 'true';

/**
 * Public origin used when building share links, e.g. "https://foundyflashcards.com".
 * Falls back to the current origin + BASE_PATH at runtime.
 */
export const PUBLIC_APP_URL = env('VITE_PUBLIC_APP_URL').replace(/\/+$/, '');

/** Number of reports after which a public deck is hidden pending review. */
export const REPORT_HIDE_THRESHOLD = 3;
