import Dexie, { type Table } from 'dexie';
import type {
  Deck,
  Flashcard,
  Folder,
  ImportHistoryEntry,
  MetaRecord,
  PreferencesRecord,
  ReviewLog,
  SharedRef,
  StudySession,
} from '@/types';
import { installChangeTracking } from '@/sync/tracking';
import type { ConflictRecord, PendingRemote, SyncStateRecord, Tombstone } from '@/sync/types';

/** A full local backup kept on this device before risky operations. */
export interface SnapshotRecord {
  id: string;
  createdAt: number;
  label: string;
  /** JSON of a FoundyBackup. */
  json: string;
  bytes: number;
}

/** The guest (signed-out) workspace. Existing users' data lives here, untouched. */
export const DB_NAME = 'foundy-flashcards';

/** Each signed-in account gets its own database, so accounts never see each other's data. */
export function accountDbName(uid: string): string {
  return `${DB_NAME}-u-${uid}`;
}

export interface FoundyDBOptions {
  /** Record local changes for cloud sync (account workspaces only). */
  sync?: boolean;
}

/**
 * IndexedDB database (via Dexie).
 *
 * Versioning rules:
 *  - Never edit a released version's schema; add a new `.version(n)` instead.
 *  - Put data back-fills in `.upgrade()` so existing users are migrated
 *    in place and nothing is lost when the app updates.
 */
export class FoundyDB extends Dexie {
  decks!: Table<Deck, string>;
  cards!: Table<Flashcard, string>;
  folders!: Table<Folder, string>;
  reviews!: Table<ReviewLog, string>;
  sessions!: Table<StudySession, string>;
  preferences!: Table<PreferencesRecord, string>;
  imports!: Table<ImportHistoryEntry, string>;
  meta!: Table<MetaRecord, string>;
  sharedRefs!: Table<SharedRef, string>;
  // Sync bookkeeping. Never cleared by "delete all data" and never backed up.
  tombstones!: Table<Tombstone, [string, string]>;
  syncState!: Table<SyncStateRecord, string>;
  pendingRemote!: Table<PendingRemote, [string, string]>;
  conflicts!: Table<ConflictRecord, string>;
  snapshots!: Table<SnapshotRecord, string>;

  readonly syncEnabled: boolean;

  constructor(name = DB_NAME, options: FoundyDBOptions = {}) {
    super(name);
    this.syncEnabled = !!options.sync;

    // v1 — initial schema.
    this.version(1).stores({
      decks: 'id, name, folderId, archived, updatedAt, lastStudiedAt, lastOpenedAt, *tags',
      cards: 'id, deckId, due, flagged, updatedAt, *tags',
      folders: 'id, name',
      reviews: 'id, cardId, deckId, sessionId, reviewedAt, mode',
      sessions: 'id, startedAt, mode',
      preferences: 'id',
      imports: 'id, createdAt, deckId',
      meta: 'key',
    });

    // v2 — compound indexes for ordered card lists and per-deck due queries,
    // plus a back-fill guaranteeing every card has aliases/position fields.
    this.version(2)
      .stores({
        cards: 'id, deckId, due, flagged, updatedAt, *tags, [deckId+position], [deckId+due]',
      })
      .upgrade(async (tx) => {
        await tx
          .table('cards')
          .toCollection()
          .modify((card: Partial<Flashcard>) => {
            if (!Array.isArray(card.aliases)) card.aliases = [];
            if (typeof card.position !== 'number') card.position = card.createdAt ?? Date.now();
          });
        await tx.table('meta').put({ key: 'migratedToV2At', value: Date.now() });
      });

    // v3 — cloud sync. Adds a `_dirty` index to every synced table, the
    // "shared with me" list, and sync bookkeeping tables. Existing records get
    // sync metadata so they are uploaded the first time this workspace syncs.
    this.version(3)
      .stores({
        decks: 'id, name, folderId, archived, updatedAt, lastStudiedAt, lastOpenedAt, *tags, _dirty',
        cards: 'id, deckId, due, flagged, updatedAt, *tags, [deckId+position], [deckId+due], _dirty',
        folders: 'id, name, _dirty',
        reviews: 'id, cardId, deckId, sessionId, reviewedAt, mode, _dirty',
        sessions: 'id, startedAt, mode, _dirty',
        preferences: 'id, _dirty',
        imports: 'id, createdAt, deckId, _dirty',
        sharedRefs: 'slug, openedAt, savedDeckId, _dirty',
        tombstones: '[table+id], table',
        syncState: 'key',
        pendingRemote: '[collection+id]',
        conflicts: 'id, at',
        snapshots: 'id, createdAt',
      })
      .upgrade(async (tx) => {
        const now = Date.now();
        for (const name of ['decks', 'folders', 'reviews', 'sessions', 'preferences', 'imports']) {
          await tx
            .table(name)
            .toCollection()
            .modify((r: Record<string, unknown>) => {
              r._dirty = 1;
              r._lm = (r.updatedAt as number) ?? (r.createdAt as number) ?? (r.reviewedAt as number) ?? (r.startedAt as number) ?? now;
            });
        }
        await tx
          .table('cards')
          .toCollection()
          .modify((c: Flashcard) => {
            c._dirty = 3;
            c._lm = c.updatedAt ?? now;
            c._lmP = c.srs?.lastReview ?? c.updatedAt ?? now;
          });
      });

    installChangeTracking(this);
  }
}

/* -------------------------------------------------------------------------- */
/* Active workspace                                                           */
/* -------------------------------------------------------------------------- */

const ACTIVE_ACCOUNT_KEY = 'foundy:activeAccount';

function readActiveAccount(): string | null {
  try {
    return localStorage.getItem(ACTIVE_ACCOUNT_KEY) || null;
  } catch {
    return null;
  }
}

function openFor(uid: string | null): FoundyDB {
  return uid ? new FoundyDB(accountDbName(uid), { sync: true }) : new FoundyDB(DB_NAME);
}

let activeUid: string | null = null;

/**
 * The active workspace database. This is a live binding: every module that
 * imports `db` sees the new instance after `switchWorkspace()`. React trees
 * are remounted on switch (see WorkspaceGate) so live queries resubscribe.
 */
export let db: FoundyDB = openFor(null);

const listeners = new Set<() => void>();

/** Called once at start-up (before rendering) to reopen the last signed-in account offline. */
export function initWorkspace(cloudEnabled: boolean): void {
  const uid = cloudEnabled ? readActiveAccount() : null;
  if (uid && uid !== activeUid) {
    db.close();
    activeUid = uid;
    db = openFor(uid);
  }
}

export function getActiveAccount(): string | null {
  return activeUid;
}

/** Switch to the guest workspace (null) or an account workspace. */
export async function switchWorkspace(uid: string | null): Promise<void> {
  if (uid === activeUid) return;
  try {
    if (uid) localStorage.setItem(ACTIVE_ACCOUNT_KEY, uid);
    else localStorage.removeItem(ACTIVE_ACCOUNT_KEY);
  } catch {
    /* storage unavailable: falls back to guest on next start */
  }
  const previous = db;
  activeUid = uid;
  db = openFor(uid);
  await db.open();
  previous.close();
  listeners.forEach((l) => l());
}

export function subscribeWorkspace(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function workspaceKey(): string {
  return db.name;
}

/** Remove an account's cached data from this device (used on sign-out). */
export async function deleteAccountCache(uid: string): Promise<void> {
  if (uid === activeUid) throw new Error('Switch away from this account before deleting its local cache.');
  await Dexie.delete(accountDbName(uid));
  // Unsaved editor drafts hold the account's card text, so they go with it.
  try {
    const prefix = `foundy:draft:${accountDbName(uid)}:`;
    for (const key of Object.keys(localStorage)) if (key.startsWith(prefix)) localStorage.removeItem(key);
  } catch {
    /* storage unavailable */
  }
}

/** Open the guest workspace read-only alongside an account workspace (migration). */
export function openGuestDatabase(): FoundyDB {
  return new FoundyDB(DB_NAME);
}

/** Ask the browser to keep our storage even under pressure (best-effort). */
export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (navigator.storage?.persist) {
      const already = await navigator.storage.persisted?.();
      if (already) return true;
      return await navigator.storage.persist();
    }
  } catch {
    /* unsupported */
  }
  return false;
}

export async function getStorageEstimate(): Promise<{ usage: number; quota: number } | null> {
  try {
    const est = await navigator.storage?.estimate?.();
    if (est) return { usage: est.usage ?? 0, quota: est.quota ?? 0 };
  } catch {
    /* unsupported */
  }
  return null;
}
