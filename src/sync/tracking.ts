import type Dexie from 'dexie';
import type { Transaction } from 'dexie';
import { DIRTY_MAIN, DIRTY_PROGRESS, SYNCED_TABLES, type SyncedTable, type Tombstone } from './types';

/**
 * Change tracking for cloud sync.
 *
 * Instead of asking every write path (repo.ts, backup restore, import, …) to
 * remember to queue a sync, Dexie table hooks mark each written record as
 * dirty *inside the same transaction* as the write. A change can therefore
 * never be committed without also being queued for upload — even if the tab
 * is closed a millisecond later.
 *
 * Deletes are recorded as tombstones right after their transaction commits.
 * If that tiny window is ever lost, the record merely reappears on the next
 * sync (safe), rather than silently vanishing.
 *
 * Writes made by the sync engine itself run inside a "system" transaction
 * (see runSystemTx) and are not tracked, which prevents echo loops.
 */

/* --------------------------------- clock ---------------------------------- */

let lastLm = 0;

/**
 * Logical modification time: wall-clock ms, but never earlier than any time
 * this device has already produced or observed from the cloud. This keeps
 * "newest wins" sensible even when a device clock runs a little behind.
 */
export function nextLm(): number {
  const n = Math.max(Date.now(), lastLm + 1);
  lastLm = n;
  return n;
}

export function observeLm(lm: number): void {
  if (Number.isFinite(lm) && lm > lastLm) lastLm = lm;
}

/** Times already stored on a record (possibly from a faster clock) must be outranked by the next change. */
function observeRecord(obj: Record<string, unknown> | undefined): void {
  observeLm(obj?._lm as number);
  observeLm(obj?._lmP as number);
}

/** The newest time produced or observed, so it can be remembered across reloads. */
export function latestLm(): number {
  return lastLm;
}

/** Forget what this session has seen, as a page reload does (tests). */
export function resetClock(): void {
  lastLm = 0;
}

/* --------------------------- system transactions -------------------------- */

const systemTxs = new WeakSet<object>();

function isSystem(trans: Transaction | undefined | null): boolean {
  let t: (Transaction & { parent?: Transaction }) | undefined | null = trans;
  while (t) {
    if (systemTxs.has(t)) return true;
    t = t.parent;
  }
  return false;
}

/** Run writes that must not be tracked as local edits (applying cloud data, clearing dirty flags). */
export function runSystemTx<T>(db: Dexie, tables: string[], fn: () => Promise<T>): Promise<T> {
  return db.transaction('rw', tables, async (tx) => {
    systemTxs.add(tx);
    return fn();
  });
}

/* ------------------------------ field groups ------------------------------ */

/** Card fields that make up learning progress (synced as a separate document). */
export const PROGRESS_FIELDS = ['srs', 'due', 'flagged'] as const;
/** Deck fields that change on every open/review; they ride along with other changes and merge with max(). */
export const DECK_ACTIVITY_FIELDS = ['lastOpenedAt', 'lastStudiedAt'] as const;

const progressSet = new Set<string>(PROGRESS_FIELDS);
const activitySet = new Set<string>(DECK_ACTIVITY_FIELDS);

/** Structural equality for plain JSON-like values (records hold no Dates/Maps). */
export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const bb = b as unknown[];
    return a.length === bb.length && a.every((v, i) => deepEqual(v, bb[i]));
  }
  const ka = Object.keys(a as object);
  const kb = Object.keys(b as object);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

function getPath(obj: Record<string, unknown>, path: string): unknown {
  let cur: unknown = obj;
  for (const part of path.split('.')) {
    if (typeof cur !== 'object' || cur === null) return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

/** Keys in `mods` whose value actually differs from the stored object. */
export function changedKeys(mods: Record<string, unknown>, obj: Record<string, unknown>): string[] {
  return Object.keys(mods).filter((k) => !deepEqual(mods[k], getPath(obj, k)));
}

/** Which dirty bits a modification touches. Exported for tests. */
export function dirtyBitsFor(table: SyncedTable, changedKeys: string[]): number {
  let bits = 0;
  for (const raw of changedKeys) {
    const key = raw.split('.')[0];
    if (key.startsWith('_')) continue;
    if (table === 'cards' && progressSet.has(key)) bits |= DIRTY_PROGRESS;
    else if (table === 'decks' && activitySet.has(key)) continue;
    else bits |= DIRTY_MAIN;
  }
  return bits;
}

/* --------------------------------- events --------------------------------- */

type Listener = () => void;
const changeListeners = new WeakMap<Dexie, Set<Listener>>();

/** Subscribe to "something local changed and needs uploading". */
export function onLocalChange(db: Dexie, listener: Listener): () => void {
  let set = changeListeners.get(db);
  if (!set) changeListeners.set(db, (set = new Set()));
  set.add(listener);
  return () => set!.delete(listener);
}

function emit(db: Dexie) {
  changeListeners.get(db)?.forEach((l) => {
    try {
      l();
    } catch {
      /* listener errors must not break writes */
    }
  });
}

const notifiedTxs = new WeakSet<object>();
/**
 * A nested Dexie transaction "completes" while its parent is still open and
 * without access to other tables, so wait for the outermost one.
 */
function rootTx(trans: Transaction): Transaction {
  let t = trans as Transaction & { parent?: Transaction };
  while (t.parent) t = t.parent as typeof t;
  return t;
}

function notifyAfterCommit(db: Dexie, inner: Transaction) {
  const trans = rootTx(inner);
  if (notifiedTxs.has(trans)) return;
  notifiedTxs.add(trans);
  trans.on('complete', () => emit(db));
}

/* -------------------------------- tombstones ------------------------------ */

/** Deletes recorded per transaction; written only if that transaction commits. */
const txTombstones = new WeakMap<object, Tombstone[]>();

function queueTombstone(db: Dexie, inner: Transaction, t: Tombstone) {
  const trans = rootTx(inner);
  const existing = txTombstones.get(trans);
  if (existing) {
    existing.push(t);
    return;
  }
  const batch = [t];
  txTombstones.set(trans, batch);
  trans.on('complete', () => {
    if (!db.isOpen()) return;
    void db
      .table('tombstones')
      .bulkPut(batch)
      .catch((e: unknown) => console.warn('Could not record deletions for sync', e))
      .finally(() => emit(db));
  });
}

/* ---------------------------------- hooks --------------------------------- */

interface TrackableDb extends Dexie {
  syncEnabled: boolean;
}

/** Install tracking hooks on an account database. Guest databases are not tracked. */
export function installChangeTracking(db: TrackableDb): void {
  if (!db.syncEnabled) return;

  for (const tableName of SYNCED_TABLES) {
    const table = db.table(tableName);

    table.hook('creating', function (_key, obj: Record<string, unknown>, trans) {
      if (isSystem(trans)) return;
      const lm = nextLm();
      obj._lm = lm;
      if (tableName === 'cards') {
        obj._lmP = lm;
        obj._dirty = DIRTY_MAIN | DIRTY_PROGRESS;
      } else {
        obj._dirty = DIRTY_MAIN;
      }
      notifyAfterCommit(db, trans);
    });

    // Dexie's typings model the updating hook's return as void; returning an
    // object is the documented way to add modifications, hence the cast.
    const onUpdating = function (mods: Record<string, unknown>, _key: unknown, obj: Record<string, unknown>, trans: Transaction) {
      if (isSystem(trans)) return undefined;
      // Dexie may report unchanged fields (e.g. multi-entry index arrays), so diff for real.
      const bits = dirtyBitsFor(tableName, changedKeys(mods, obj));
      if (!bits) return undefined;
      observeRecord(obj);
      const lm = nextLm();
      const extra: Record<string, unknown> = { _dirty: ((obj._dirty as number) | 0) | bits };
      if (bits & DIRTY_MAIN) extra._lm = lm;
      if (bits & DIRTY_PROGRESS) extra._lmP = lm;
      notifyAfterCommit(db, trans);
      return extra;
    };
    table.hook('updating', onUpdating as unknown as (mods: object) => void);

    table.hook('deleting', function (key, obj: Record<string, unknown> | undefined, trans) {
      if (isSystem(trans)) return;
      observeRecord(obj);
      const t: Tombstone = { table: tableName, id: String(key), deletedAt: nextLm() };
      if (tableName === 'reviews' && obj && typeof obj.reviewedAt === 'number') t.reviewedAt = obj.reviewedAt;
      queueTombstone(db, trans, t);
    });
  }
}

/** Remove sync bookkeeping fields (for backups, exports and copies). */
export function stripSyncFields<T extends object>(record: T): T {
  const out = { ...record } as Record<string, unknown>;
  delete out._dirty;
  delete out._lm;
  delete out._lmP;
  return out as T;
}
