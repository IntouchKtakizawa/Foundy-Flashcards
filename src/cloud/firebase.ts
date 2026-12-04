import { initializeApp, type FirebaseApp } from 'firebase/app';
import {
  browserLocalPersistence,
  browserPopupRedirectResolver,
  connectAuthEmulator,
  indexedDBLocalPersistence,
  initializeAuth,
  type Auth,
} from 'firebase/auth';
import { connectFirestoreEmulator, initializeFirestore, memoryLocalCache, type Firestore } from 'firebase/firestore';
import { connectStorageEmulator, getStorage, type FirebaseStorage } from 'firebase/storage';
import { FIREBASE_CONFIG, STORAGE_ENABLED, USE_EMULATORS } from './config';

/**
 * Firebase services. This module (and everything that imports Firebase) is
 * only ever loaded with dynamic import(), so local-only users never download
 * the SDK. See loadFirebase() in ./lazy.ts.
 */
export interface FirebaseServices {
  app: FirebaseApp;
  auth: Auth;
  firestore: Firestore;
  storage: FirebaseStorage | null;
}

let services: FirebaseServices | null = null;

export function getFirebase(): FirebaseServices {
  if (services) return services;
  if (!FIREBASE_CONFIG) throw new Error('Cloud features are not configured for this build.');
  const app = initializeApp(FIREBASE_CONFIG);
  // Sessions survive reloads and restarts (IndexedDB, falling back to localStorage).
  const auth = initializeAuth(app, {
    persistence: [indexedDBLocalPersistence, browserLocalPersistence],
    popupRedirectResolver: browserPopupRedirectResolver,
  });
  // Memory cache only: Dexie is the offline store. A persistent Firestore cache
  // would be a second, per-project copy of private data that outlives sign-out.
  const firestore = initializeFirestore(app, { localCache: memoryLocalCache(), ignoreUndefinedProperties: true });
  const storage = STORAGE_ENABLED ? getStorage(app) : null;
  if (USE_EMULATORS) {
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    connectFirestoreEmulator(firestore, '127.0.0.1', 8080);
    if (storage) connectStorageEmulator(storage, '127.0.0.1', 9199);
  }
  services = { app, auth, firestore, storage };
  return services;
}
