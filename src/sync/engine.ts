import type { Table } from 'dexie';
import type { FoundyDB } from '@/db/database';
import { uid } from '@/lib/utils';
import { COLLECTION_TO_TABLE, TABLE_TO_COLLECTION, conflictLabel, decideMain, decideProgress, keyOf, toRemote, type Decision } from './merge';
import { latestLm, observeLm, onLocalChange, runSystemTx } from './tracking';
import {
  COLLECTIONS,
  DIRTY_MAIN,
  DIRTY_PROGRESS,
  SYNCED_TABLES,
  type CollectionName,
  type ConflictRecord,
  type RemoteRecord,
  type RemoteStore,
  type SyncStatus,
  type SyncedTable,
  type Tombstone,
} from './types';

type Rec = Record<string, unknown>;

/** Re-read a few minutes of history on each pull to cover server clock/commit ordering. */
const PULL_OVERLAP_MS = 5 * 60 * 1000;
const PUSH_CHUNK = 200;
const APPLY_CHUNK = 250;
const MAX_CONFLICTS = 200;
const REMOTE_TIMEOUT_MS = 45_000;

export interface SyncEngineOptions {
  db: FoundyDB;
  remote: RemoteStore;
  /** Subscribe to realtime updates after the first sync (default true). */
  realtime?: boolean;
  /** Debounce between a local edit and its upload. */
  debounceMs?: number;
  /** Override connectivity detection (tests). */
  isOnline?: () => boolean;
  onStatus?: (status: SyncStatus) => void;
}

function withTimeout<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`${what} timed out. Check your connection.`)), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

function describeError(e: unknown): string {
  const code = (e as { code?: string })?.code ?? '';
  if (code.includes('permission-denied')) return 'The cloud refused a change. Try signing out and in again.';
  if (code.includes('unauthenticated')) return 'Your sign-in expired. Please sign in again.';
  if (code.includes('resource-exhausted')) return 'The cloud quota is used up for now. Changes are kept on this device and will sync later.';
  if (code.includes('unavailable')) return 'The cloud is unreachable. Changes are kept on this device and will sync later.';
  return e instanceof Error ? e.message : 'Sync failed.';
}

/**
 * Offline-first sync between one account's IndexedDB workspace and the cloud.
 *
 * - The UI only ever reads and writes IndexedDB; it never waits for the network.
 * - Local writes are marked dirty by tracking hooks; the engine uploads them,
 *   debounced, and retries with back-off until the cloud confirms.
 * - A dirty flag is cleared only if the record did not change again while the
 *   upload was in flight, so concurrent edits are never lost.
 * - Remote changes are pulled incrementally (and in realtime when available)
 *   and merged with the rules in merge.ts.
 * - Every cycle runs strictly one at a time.
 */
export class SyncEngine {
  readonly db: FoundyDB;
  private readonly remote: RemoteStore;
  private readonly opts: SyncEngineOptions;
  private queue: Promise<unknown> = Promise.resolve();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private interval: ReturnType<typeof setInterval> | null = null;
  private cleanup: Array<() => void> = [];
  private subscriptions: Array<() => void> = [];
  private failures = 0;
  /** Changes the cloud refused although it holds nothing newer (invalid or too large). */
  private refused = 0;
  private stopped = true;
  private _status: SyncStatus = { phase: 'idle', pending: 0, lastSyncedAt: null, error: null, initialLoad: true };

  constructor(opts: SyncEngineOptions) {
    this.db = opts.db;
    this.remote = opts.remote;
    this.opts = opts;
  }

  get status(): SyncStatus {
    return this._status;
  }

  private setStatus(patch: Partial<SyncStatus>) {
    this._status = { ...this._status, ...patch };
    this.opts.onStatus?.(this._status);
  }

  private online(): boolean {
    if (this.opts.isOnline) return this.opts.isOnline();
    return typeof navigator === 'undefined' ? true : navigator.onLine !== false;
  }

  /* --------------------------------- lifecycle -------------------------------- */

  async start(): Promise<void> {
    if (!this.stopped) return;
    this.stopped = false;
    // A restored record has no stored time, so the next change must still outrank what was seen before a reload.
    observeLm((await this.getState<number>('clock')) as number);
    const initialDone = await this.getState<boolean>('initialLoadDone');
    const lastSyncedAt = (await this.getState<number>('lastSyncedAt')) ?? null;
    this.setStatus({ initialLoad: !initialDone, lastSyncedAt });
    await this.refreshPending();

    this.cleanup.push(
      onLocalChange(this.db, () => {
        void this.refreshPending();
        this.schedule(this.opts.debounceMs ?? 1500);
      }),
    );
    if (typeof window !== 'undefined') {
      const onOnline = () => this.schedule(0);
      const onOffline = () => this.setStatus({ phase: 'offline' });
      const onVisible = () => {
        if (document.visibilityState === 'visible') this.schedule(0);
      };
      window.addEventListener('online', onOnline);
      window.addEventListener('offline', onOffline);
      document.addEventListener('visibilitychange', onVisible);
      this.cleanup.push(() => {
        window.removeEventListener('online', onOnline);
        window.removeEventListener('offline', onOffline);
        document.removeEventListener('visibilitychange', onVisible);
      });
      // Safety net: retry periodically even without events.
      this.interval = setInterval(() => this.schedule(0), 60_000);
    }
    this.schedule(0);
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    if (this.interval) clearInterval(this.interval);
    this.timer = null;
    this.interval = null;
    this.cleanup.forEach((f) => f());
    this.cleanup = [];
    this.unsubscribe();
  }

  private unsubscribe() {
    this.subscriptions.forEach((f) => f());
    this.subscriptions = [];
  }

  private schedule(delay: number) {
    if (this.stopped) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.syncNow().catch(() => undefined);
    }, delay);
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** Run one full sync cycle now (pull, then push). Resolves when it finishes. */
  syncNow(): Promise<void> {
    return this.enqueue(() => this.cycle());
  }

  /** Wait for queued work (tests, sign-out). */
  async idle(): Promise<void> {
    await this.queue;
  }

  private async cycle(): Promise<void> {
    if (!this.online()) {
      this.setStatus({ phase: 'offline' });
      return;
    }
    this.setStatus({ phase: 'syncing', error: null });
    try {
      await this.pullAll();
      if (this._status.initialLoad) {
        await this.setState('initialLoadDone', true);
        this.setStatus({ initialLoad: false });
      }
      this.refused = 0;
      await this.pushAll();
      const now = Date.now();
      await this.setState('lastSyncedAt', now);
      await this.setState('clock', latestLm());
      this.failures = 0;
      await this.refreshPending();
      const refusedMsg = this.refused
        ? `${this.refused} change${this.refused === 1 ? ' was' : 's were'} refused by the cloud (possibly too large). They are kept on this device.`
        : null;
      this.setStatus({ phase: refusedMsg ? 'error' : 'synced', lastSyncedAt: now, error: refusedMsg });
      if (this.opts.realtime !== false && this.remote.subscribe && !this.subscriptions.length && !this.stopped) await this.subscribeAll();
    } catch (e) {
      this.failures++;
      await this.refreshPending().catch(() => undefined);
      this.setStatus({ phase: this.online() ? 'error' : 'offline', error: describeError(e) });
      // Exponential back-off: 5s, 10s, 20s … up to 5 minutes.
      this.schedule(Math.min(300_000, 5000 * 2 ** Math.min(6, this.failures - 1)));
      throw e;
    }
  }

  /* ----------------------------------- state ----------------------------------- */

  private async getState<T>(key: string): Promise<T | undefined> {
    return (await this.db.syncState.get(key))?.value as T | undefined;
  }

  private async setState(key: string, value: unknown): Promise<void> {
    await this.db.syncState.put({ key, value });
  }

  async getDeviceId(): Promise<string> {
    let id = await this.getState<string>('deviceId');
    if (!id) {
      id = uid();
      await this.setState('deviceId', id);
    }
    return id;
  }

  /** Count of local changes the cloud has not confirmed yet. */
  async pendingCount(): Promise<number> {
    let n = await this.db.tombstones.count();
    for (const t of SYNCED_TABLES) n += await this.table(t).where('_dirty').above(0).count();
    return n;
  }

  private async refreshPending() {
    if (!this.db.isOpen()) return;
    const pending = await this.pendingCount();
    if (pending !== this._status.pending) this.setStatus({ pending });
  }

  private table(t: SyncedTable): Table<Rec, string> {
    return this.db.table(t) as unknown as Table<Rec, string>;
  }

  /* ------------------------------------ pull ----------------------------------- */

  private async pullAll(): Promise<void> {
    for (const collection of COLLECTIONS) {
      const cursor = (await this.getState<number>(`cursor:${collection}`)) ?? 0;
      const res = await withTimeout(this.remote.pull(collection, Math.max(0, cursor - PULL_OVERLAP_MS)), REMOTE_TIMEOUT_MS, 'Downloading changes');
      await this.applyRemote(collection, res.records);
      if (res.cursor > cursor) await this.setState(`cursor:${collection}`, res.cursor);
    }
    await this.retryStashed();
  }

  private async subscribeAll(): Promise<void> {
    for (const collection of COLLECTIONS) {
      const cursor = (await this.getState<number>(`cursor:${collection}`)) ?? 0;
      const unsub = this.remote.subscribe!(
        collection,
        cursor,
        (res) => {
          if (!res.records.length) return;
          void this.enqueue(async () => {
            await this.applyRemote(collection, res.records);
            const current = (await this.getState<number>(`cursor:${collection}`)) ?? 0;
            if (res.cursor > current) await this.setState(`cursor:${collection}`, res.cursor);
            if (collection === 'cards') await this.retryStashed();
          }).catch((e) => console.warn('Realtime update failed', e));
        },
        () => {
          // Listener broke (e.g. token expiry); drop all and resubscribe on the next cycle.
          this.unsubscribe();
          this.schedule(5000);
        },
      );
      this.subscriptions.push(unsub);
    }
  }

  /** Apply cloud records to IndexedDB without marking them as local edits. */
  async applyRemote(collection: CollectionName, records: RemoteRecord[]): Promise<void> {
    if (!records.length) return;
    const tableName = COLLECTION_TO_TABLE[collection];
    const table = this.table(tableName);
    for (let i = 0; i < records.length; i += APPLY_CHUNK) {
      const chunk = records.slice(i, i + APPLY_CHUNK);
      await runSystemTx(this.db, [tableName, 'conflicts', 'pendingRemote', 'tombstones'], async () => {
        const locals = await table.bulkGet(chunk.map((r) => r.id));
        for (let j = 0; j < chunk.length; j++) {
          const remote = chunk[j];
          observeLm(remote.lm);
          const local = locals[j];
          // A pending local delete wins over older remote versions.
          if (!local && !remote.deleted) {
            const tomb = await this.db.tombstones.get([tableName, remote.id]);
            if (tomb && tomb.deletedAt >= remote.lm) continue;
            // Only the record itself can revive it: a review made elsewhere must not cancel the delete.
            if (tomb && collection !== 'progress') await this.db.tombstones.delete([tableName, remote.id]);
          }
          const decision: Decision = collection === 'progress' ? decideProgress(local, remote) : decideMain(tableName, local, remote, (v) => !!this.remote.keepsLocalOnly?.(v));
          await this.execute(tableName, collection, remote, local, decision);
        }
      });
    }
  }

  private async execute(tableName: SyncedTable, collection: CollectionName, remote: RemoteRecord, local: Rec | undefined, d: Decision): Promise<void> {
    const table = this.table(tableName);
    switch (d.type) {
      case 'noop':
        return;
      case 'stash':
        await this.db.pendingRemote.put({ collection, id: remote.id, record: remote });
        return;
      case 'clean':
        await table.update(remote.id, { _dirty: ((local?._dirty as number) | 0) & ~d.bits });
        return;
      case 'put':
        if (d.conflict) await this.saveConflict(tableName, d.conflict);
        await table.put(d.record);
        if (tableName === 'cards' && !local) {
          const stashed = await this.db.pendingRemote.get(['progress', remote.id]);
          if (stashed) {
            const p = decideProgress(d.record, stashed.record);
            if (p.type === 'patch') await table.update(remote.id, p.patch);
            await this.db.pendingRemote.delete(['progress', remote.id]);
          }
        }
        return;
      case 'patch':
        if (d.conflict) await this.saveConflict(tableName, d.conflict);
        await table.update(remote.id, d.patch);
        return;
      case 'delete':
        if (d.conflict) await this.saveConflict(tableName, d.conflict);
        await table.delete(remote.id);
        return;
    }
  }

  private async retryStashed(): Promise<void> {
    const stashed = await this.db.pendingRemote.where('[collection+id]').between(['progress', ''], ['progress', '￿']).toArray();
    if (!stashed.length) return;
    const present = (await this.db.cards.bulkGet(stashed.map((s) => s.id))).filter(Boolean).map((c) => c!.id);
    if (!present.length) return;
    const ready = stashed.filter((s) => present.includes(s.id));
    await this.applyRemote('progress', ready.map((s) => s.record));
    await this.db.pendingRemote.bulkDelete(ready.map((s) => ['progress', s.id] as [string, string]));
  }

  private async saveConflict(table: SyncedTable, local: Rec): Promise<void> {
    const entry: ConflictRecord = {
      id: uid(),
      table,
      recordId: keyOf(table, local),
      label: conflictLabel(table, local),
      local: { ...local },
      at: Date.now(),
    };
    await this.db.conflicts.put(entry);
    const count = await this.db.conflicts.count();
    if (count > MAX_CONFLICTS) {
      const oldest = await this.db.conflicts.orderBy('at').limit(count - MAX_CONFLICTS).primaryKeys();
      await this.db.conflicts.bulkDelete(oldest);
    }
  }

  /* ------------------------------------ push ----------------------------------- */

  private async pushAll(): Promise<void> {
    for (const tableName of SYNCED_TABLES) {
      const table = this.table(tableName);
      const dirty = await table.where('_dirty').above(0).toArray();
      for (let i = 0; i < dirty.length; i += PUSH_CHUNK) {
        await this.pushRecords(tableName, dirty.slice(i, i + PUSH_CHUNK));
      }
    }
    await this.pushTombstones();
  }

  private async pushRecords(tableName: SyncedTable, records: Rec[]): Promise<void> {
    const byCollection = new Map<CollectionName, RemoteRecord[]>();
    for (const rec of records) {
      for (const { collection, record } of toRemote(tableName, rec)) {
        let list = byCollection.get(collection);
        if (!list) byCollection.set(collection, (list = []));
        list.push(record);
      }
    }
    const rejected = new Map<CollectionName, Set<string>>();
    for (const [collection, list] of byCollection) {
      if (this.remote.prepare) await this.remote.prepare(collection, list);
      const res = await withTimeout(this.remote.push(collection, list), REMOTE_TIMEOUT_MS, 'Uploading changes');
      if (res.rejected.length) {
        rejected.set(collection, new Set(res.rejected));
        // The cloud holds something newer: fetch it and merge (the newer side wins).
        const fresh = await withTimeout(this.remote.fetch(collection, res.rejected), REMOTE_TIMEOUT_MS, 'Downloading changes');
        await this.applyRemote(collection, fresh);
        const sent = new Map(list.map((r) => [r.id, r.lm]));
        const newer = new Set(fresh.filter((f) => f.lm > (sent.get(f.id) ?? 0)).map((f) => f.id));
        this.refused += res.rejected.filter((id) => !newer.has(id)).length;
      }
    }

    // Clear the bits we uploaded, but only if the record wasn't edited meanwhile.
    const table = this.table(tableName);
    await runSystemTx(this.db, [tableName], async () => {
      for (const rec of records) {
        const id = keyOf(tableName, rec);
        const current = await table.get(id);
        if (!current) continue;
        let bits = (current._dirty as number) | 0;
        const mainColl = TABLE_TO_COLLECTION[tableName];
        if ((rec._dirty as number) & DIRTY_MAIN && current._lm === rec._lm && !rejected.get(mainColl)?.has(id)) bits &= ~DIRTY_MAIN;
        if (tableName === 'cards' && (rec._dirty as number) & DIRTY_PROGRESS && current._lmP === rec._lmP && !rejected.get('progress')?.has(id)) bits &= ~DIRTY_PROGRESS;
        if (bits !== current._dirty) await table.update(id, { _dirty: bits });
      }
    });
  }

  private async pushTombstones(): Promise<void> {
    const all = await this.db.tombstones.toArray();
    if (!all.length) return;
    const byTable = new Map<SyncedTable, Tombstone[]>();
    for (const t of all) {
      let list = byTable.get(t.table);
      if (!list) byTable.set(t.table, (list = []));
      list.push(t);
    }
    for (const [tableName, tombs] of byTable) {
      // A record re-created after its delete (e.g. restored from a backup) wins.
      const existing = await this.table(tableName).bulkGet(tombs.map((t) => t.id));
      const live = tombs.filter((_, i) => !existing[i]);
      const resurrected = tombs.filter((_, i) => !!existing[i]);
      if (resurrected.length) await this.db.tombstones.bulkDelete(resurrected.map((t) => [t.table, t.id] as [string, string]));
      for (let i = 0; i < live.length; i += PUSH_CHUNK) {
        const chunk = live.slice(i, i + PUSH_CHUNK);
        const deletions: RemoteRecord[] = chunk.map((t) => ({ id: t.id, lm: t.deletedAt, deleted: true, data: t.reviewedAt ? { reviewedAt: t.reviewedAt } : null }));
        const collections: CollectionName[] = tableName === 'cards' ? ['cards', 'progress'] : [TABLE_TO_COLLECTION[tableName]];
        const rejected = new Set<string>();
        for (const c of collections) {
          const res = await withTimeout(this.remote.push(c, deletions), REMOTE_TIMEOUT_MS, 'Uploading deletions');
          res.rejected.forEach((id) => rejected.add(id));
          if (res.rejected.length) await this.applyRemote(c, await this.remote.fetch(c, res.rejected));
        }
        // Rejected deletes lost to a newer edit (the record was restored above); drop them either way.
        await this.db.tombstones.bulkDelete(chunk.map((t) => [t.table, t.id] as [string, string]));
      }
    }
  }
}
