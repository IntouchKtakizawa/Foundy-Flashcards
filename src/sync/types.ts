/** Local tables that are mirrored to the cloud. */
export type SyncedTable = 'decks' | 'cards' | 'folders' | 'reviews' | 'sessions' | 'imports' | 'preferences' | 'sharedRefs';

export const SYNCED_TABLES: SyncedTable[] = ['folders', 'decks', 'cards', 'sessions', 'reviews', 'imports', 'preferences', 'sharedRefs'];

/**
 * Cloud collections. Cards are split in two: `cards` holds the content and
 * `progress` holds the learner's FSRS state, so a text edit on one device and
 * a review on another never overwrite each other, and progress never travels
 * with shared decks.
 */
export type CollectionName = 'folders' | 'decks' | 'cards' | 'progress' | 'sessions' | 'reviews' | 'imports' | 'settings' | 'sharedRefs';

/** Content first so progress usually finds its card; settings last. */
export const COLLECTIONS: CollectionName[] = ['folders', 'decks', 'cards', 'progress', 'sessions', 'reviews', 'imports', 'sharedRefs', 'settings'];

/** Dirty bit for the main record (or card content). */
export const DIRTY_MAIN = 1;
/** Dirty bit for card progress (srs, due, flagged). */
export const DIRTY_PROGRESS = 2;

/** A local delete waiting to be propagated. */
export interface Tombstone {
  table: SyncedTable;
  id: string;
  deletedAt: number;
  /** Reviews are stored in per-day documents in Firestore. */
  reviewedAt?: number;
}

export interface SyncStateRecord {
  key: string;
  value: unknown;
}

/** A remote record that arrived before the record it depends on (progress before its card). */
export interface PendingRemote {
  collection: CollectionName;
  id: string;
  record: RemoteRecord;
}

/** A local change that lost to a newer change from another device. Kept so it can be restored. */
export interface ConflictRecord {
  id: string;
  table: SyncedTable;
  recordId: string;
  label: string;
  local: Record<string, unknown>;
  at: number;
}

/** One record as stored in the cloud. */
export interface RemoteRecord {
  id: string;
  /** Logical modification time; the newer value wins. */
  lm: number;
  deleted: boolean;
  data: Record<string, unknown> | null;
  /** Server write time in ms (used as the pull cursor). 0 when unknown. */
  serverTime?: number;
}

export interface PushResult {
  /** Ids the server refused because it already holds a newer version. */
  rejected: string[];
}

export interface PullResult {
  records: RemoteRecord[];
  /** Highest server time seen; pass back on the next pull. */
  cursor: number;
}

/**
 * Minimal contract the sync engine needs from a cloud backend. The Firestore
 * implementation lives in src/cloud/firestoreRemote.ts; tests use an
 * in-memory implementation that simulates several devices.
 */
export interface RemoteStore {
  /**
   * Optional slow preparation before a push (e.g. uploading card images).
   * Runs without the push timeout; must be safe to repeat.
   */
  prepare?(collection: CollectionName, records: RemoteRecord[]): Promise<void>;
  push(collection: CollectionName, records: RemoteRecord[]): Promise<PushResult>;
  pull(collection: CollectionName, cursor: number): Promise<PullResult>;
  fetch(collection: CollectionName, ids: string[]): Promise<RemoteRecord[]>;
  /**
   * True for a value this cloud cannot hold (it uploads as null). Such a null
   * coming back must not erase the copy on the device that has it.
   */
  keepsLocalOnly?(value: unknown): boolean;
  /** Optional realtime updates. Returns an unsubscribe function. */
  subscribe?(collection: CollectionName, cursor: number, onChange: (result: PullResult) => void, onError: (e: unknown) => void): () => void;
}

export type SyncPhase = 'disabled' | 'idle' | 'syncing' | 'synced' | 'offline' | 'error';

export interface SyncStatus {
  phase: SyncPhase;
  /** Local changes not yet confirmed by the cloud. */
  pending: number;
  lastSyncedAt: number | null;
  error: string | null;
  /** True until the first full download of the account finished on this device. */
  initialLoad: boolean;
}
