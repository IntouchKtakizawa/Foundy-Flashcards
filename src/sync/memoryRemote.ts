import type { CollectionName, PullResult, PushResult, RemoteRecord, RemoteStore } from './types';

/**
 * In-memory cloud used by tests (and handy for local experiments). It enforces
 * the same "never overwrite a newer version" rule as firestore.rules, and
 * hands out monotonically increasing server times like Firestore does.
 */
export class MemoryRemote implements RemoteStore {
  private data = new Map<CollectionName, Map<string, RemoteRecord>>();
  private clock = 1000;
  private listeners = new Set<{ collection: CollectionName; cb: (r: PullResult) => void }>();
  /** Set to make every call fail (simulates an outage). */
  failing: Error | null = null;
  /** Number of documents written (for cost assertions). */
  writes = 0;

  private coll(c: CollectionName) {
    let m = this.data.get(c);
    if (!m) this.data.set(c, (m = new Map()));
    return m;
  }

  private check() {
    if (this.failing) throw this.failing;
  }

  async push(collection: CollectionName, records: RemoteRecord[]): Promise<PushResult> {
    this.check();
    const rejected: string[] = [];
    const written: RemoteRecord[] = [];
    for (const r of records) {
      const existing = this.coll(collection).get(r.id);
      if (existing && existing.lm > r.lm) {
        rejected.push(r.id);
        continue;
      }
      const stored: RemoteRecord = { id: r.id, lm: r.lm, deleted: r.deleted, data: r.deleted ? null : structuredClone(r.data), serverTime: ++this.clock };
      this.coll(collection).set(r.id, stored);
      this.writes++;
      written.push(stored);
    }
    if (written.length) {
      for (const l of this.listeners) if (l.collection === collection) queueMicrotask(() => l.cb({ records: written.map((w) => structuredClone(w)), cursor: this.clock }));
    }
    return { rejected };
  }

  async pull(collection: CollectionName, cursor: number): Promise<PullResult> {
    this.check();
    const records = [...this.coll(collection).values()].filter((r) => (r.serverTime ?? 0) > cursor).map((r) => structuredClone(r));
    return { records, cursor: records.reduce((m, r) => Math.max(m, r.serverTime ?? 0), cursor) };
  }

  async fetch(collection: CollectionName, ids: string[]): Promise<RemoteRecord[]> {
    this.check();
    return ids.map((id) => this.coll(collection).get(id)).filter((r): r is RemoteRecord => !!r).map((r) => structuredClone(r));
  }

  subscribe(collection: CollectionName, _cursor: number, onChange: (r: PullResult) => void): () => void {
    const entry = { collection, cb: onChange };
    this.listeners.add(entry);
    return () => this.listeners.delete(entry);
  }

  /** Test helper: peek at a stored record. */
  get(collection: CollectionName, id: string): RemoteRecord | undefined {
    return this.coll(collection).get(id);
  }

  count(collection: CollectionName): number {
    return [...this.coll(collection).values()].filter((r) => !r.deleted).length;
  }
}
