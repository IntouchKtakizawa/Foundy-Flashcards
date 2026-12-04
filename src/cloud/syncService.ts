import type { FoundyDB } from '@/db/database';
import { SyncEngine } from '@/sync/engine';
import type { SyncStatus } from '@/sync/types';
import { getFirebase } from './firebase';
import { FirestoreRemote } from './firestoreRemote';
import { ImageStore } from './images';

/** Wire the sync engine to Firestore for one signed-in account. Loaded lazily. */
export function createCloudSync(db: FoundyDB, uid: string, onStatus: (s: SyncStatus) => void): SyncEngine {
  const { firestore, storage } = getFirebase();
  const images = storage ? new ImageStore(storage, `users/${uid}/images`) : null;
  const remote = new FirestoreRemote(firestore, uid, images);
  return new SyncEngine({ db, remote, onStatus });
}
