import {
  Timestamp,
  collection,
  doc,
  documentId,
  getDocsFromServer,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  where,
  writeBatch,
  type CollectionReference,
  type DocumentData,
  type Firestore,
  type QueryDocumentSnapshot,
  type QuerySnapshot,
} from 'firebase/firestore';
import type { CollectionName, PullResult, PushResult, RemoteRecord, RemoteStore } from '@/sync/types';
import { MAX_INLINE_IMAGE_CHARS } from './config';
import { IMAGE_REF_PREFIX, ImageStore } from './images';

/**
 * Firestore layout (all private to the signed-in user, see firestore.rules):
 *
 *   users/{uid}                         profile
 *   users/{uid}/{collection}/{id}       one document per record
 *   users/{uid}/reviewDays/{YYYY-MM-DD} review logs of one UTC day, keyed by id
 *
 * Each record document carries
 *   _lm              logical modification time (newer wins; enforced by rules)
 *   _deleted         tombstone flag
 *   serverUpdatedAt  server time of the write (the incremental-pull cursor)
 *
 * Review logs are append-only and numerous, so they are grouped by day:
 * a year of daily study is ~365 small documents instead of tens of thousands.
 */

const PAGE = 500;
const META_FIELDS = ['_lm', '_deleted', 'serverUpdatedAt'];

function isPermissionDenied(e: unknown): boolean {
  return (e as { code?: string })?.code === 'permission-denied';
}

function dayOf(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function millis(v: unknown): number {
  return v instanceof Timestamp ? v.toMillis() : 0;
}

export class FirestoreRemote implements RemoteStore {
  constructor(
    private readonly fs: Firestore,
    private readonly uid: string,
    private readonly images: ImageStore | null,
  ) {}

  private col(name: CollectionName | 'reviewDays'): CollectionReference<DocumentData> {
    return collection(this.fs, 'users', this.uid, name);
  }

  /** Without Storage, a large image never leaves the device that added it. */
  keepsLocalOnly(value: unknown): boolean {
    return !this.images && typeof value === 'string' && value.startsWith('data:') && value.length > MAX_INLINE_IMAGE_CHARS;
  }

  /* ------------------------------- encoding -------------------------------- */

  private async encodeImage(value: unknown): Promise<unknown> {
    if (typeof value !== 'string' || !value.startsWith('data:')) return value;
    if (this.images) return IMAGE_REF_PREFIX + (await this.images.upload(value));
    // Without Storage, keep small images inline; larger ones stay on this device only.
    return value.length <= MAX_INLINE_IMAGE_CHARS ? value : null;
  }

  private async decodeImage(value: unknown): Promise<unknown> {
    if (typeof value !== 'string' || !value.startsWith(IMAGE_REF_PREFIX)) return value;
    if (!this.images) return null;
    return this.images.download(value.slice(IMAGE_REF_PREFIX.length));
  }

  private async toDoc(collectionName: CollectionName, r: RemoteRecord): Promise<DocumentData> {
    if (r.deleted || !r.data) return { _lm: r.lm, _deleted: true, serverUpdatedAt: serverTimestamp() };
    const data: DocumentData = { ...r.data };
    if (collectionName === 'cards') {
      data.questionImage = await this.encodeImage(data.questionImage);
      data.answerImage = await this.encodeImage(data.answerImage);
    }
    return { ...data, _lm: r.lm, _deleted: false, serverUpdatedAt: serverTimestamp() };
  }

  private async fromDoc(collectionName: CollectionName, id: string, raw: DocumentData): Promise<RemoteRecord> {
    const deleted = raw._deleted === true;
    let data: Record<string, unknown> | null = null;
    if (!deleted) {
      data = {};
      for (const [k, v] of Object.entries(raw)) if (!META_FIELDS.includes(k)) data[k] = v;
      if (collectionName === 'cards') {
        data.questionImage = await this.decodeImage(data.questionImage);
        data.answerImage = await this.decodeImage(data.answerImage);
      }
    }
    return { id, lm: typeof raw._lm === 'number' ? raw._lm : 0, deleted, data, serverTime: millis(raw.serverUpdatedAt) };
  }

  /* --------------------------------- push ---------------------------------- */

  /**
   * Upload card images before the (timed) document write, four at a time, so
   * a first sync of hundreds of illustrated cards on a slow connection makes
   * steady progress instead of timing out.
   */
  async prepare(collectionName: CollectionName, records: RemoteRecord[]): Promise<void> {
    if (collectionName !== 'cards' || !this.images) return;
    const images = [...new Set(records.flatMap((r) => [r.data?.questionImage, r.data?.answerImage]).filter((v): v is string => typeof v === 'string' && v.startsWith('data:')))];
    let next = 0;
    const worker = async () => {
      while (next < images.length) {
        const img = images[next++];
        await this.images!.upload(img);
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, images.length) }, worker));
  }

  async push(collectionName: CollectionName, records: RemoteRecord[]): Promise<PushResult> {
    if (!records.length) return { rejected: [] };
    if (collectionName === 'reviews') return this.pushReviews(records);
    const docs = await Promise.all(records.map(async (r) => ({ id: r.id, data: await this.toDoc(collectionName, r) })));
    try {
      const batch = writeBatch(this.fs);
      for (const d of docs) batch.set(doc(this.col(collectionName), d.id), d.data);
      await batch.commit();
      return { rejected: [] };
    } catch (e) {
      if (!isPermissionDenied(e)) throw e;
      // The batch is all-or-nothing; find which writes the rules refused
      // (normally: the cloud already has a newer version).
      const rejected: string[] = [];
      for (const d of docs) {
        try {
          await setDoc(doc(this.col(collectionName), d.id), d.data);
        } catch (err) {
          if (isPermissionDenied(err)) rejected.push(d.id);
          else throw err;
        }
      }
      return { rejected };
    }
  }

  private async pushReviews(records: RemoteRecord[]): Promise<PushResult> {
    const byDay = new Map<string, Record<string, unknown>>();
    for (const r of records) {
      const reviewedAt = (r.data?.reviewedAt as number | undefined) ?? undefined;
      if (typeof reviewedAt !== 'number') continue; // cannot locate the day; nothing to delete remotely
      const day = dayOf(reviewedAt);
      let items = byDay.get(day);
      if (!items) byDay.set(day, (items = {}));
      items[r.id] = r.deleted ? { _lm: r.lm, _deleted: true, reviewedAt } : { ...r.data, _lm: r.lm, _deleted: false };
    }
    const days = [...byDay.entries()];
    for (let i = 0; i < days.length; i += 400) {
      const batch = writeBatch(this.fs);
      for (const [day, items] of days.slice(i, i + 400)) {
        batch.set(doc(this.col('reviewDays'), day), { items, serverUpdatedAt: serverTimestamp() }, { merge: true });
      }
      await batch.commit();
    }
    return { rejected: [] };
  }

  /* --------------------------------- pull ---------------------------------- */

  private async decodeSnapshotDocs(collectionName: CollectionName, docs: QueryDocumentSnapshot<DocumentData>[]): Promise<RemoteRecord[]> {
    if (collectionName !== 'reviews') return Promise.all(docs.map((d) => this.fromDoc(collectionName, d.id, d.data())));
    const out: RemoteRecord[] = [];
    for (const d of docs) {
      const raw = d.data();
      const serverTime = millis(raw.serverUpdatedAt);
      for (const [id, item] of Object.entries((raw.items ?? {}) as Record<string, DocumentData>)) {
        const rec = await this.fromDoc('reviews', id, item);
        out.push({ ...rec, serverTime });
      }
    }
    return out;
  }

  async pull(collectionName: CollectionName, cursor: number): Promise<PullResult> {
    const col = this.col(collectionName === 'reviews' ? 'reviewDays' : collectionName);
    const records: RemoteRecord[] = [];
    let maxTime = cursor;
    let last: QueryDocumentSnapshot<DocumentData> | null = null;
    for (;;) {
      const base = [where('serverUpdatedAt', '>', Timestamp.fromMillis(cursor)), orderBy('serverUpdatedAt'), limit(PAGE)] as const;
      const q = last ? query(col, ...base, startAfter(last)) : query(col, ...base);
      const snap: QuerySnapshot<DocumentData> = await getDocsFromServer(q);
      records.push(...(await this.decodeSnapshotDocs(collectionName, snap.docs)));
      for (const d of snap.docs) maxTime = Math.max(maxTime, millis(d.get('serverUpdatedAt')));
      if (snap.docs.length < PAGE) break;
      last = snap.docs[snap.docs.length - 1];
    }
    return { records, cursor: maxTime };
  }

  async fetch(collectionName: CollectionName, ids: string[]): Promise<RemoteRecord[]> {
    if (collectionName === 'reviews' || !ids.length) return [];
    const out: RemoteRecord[] = [];
    for (let i = 0; i < ids.length; i += 30) {
      const snap = await getDocsFromServer(query(this.col(collectionName), where(documentId(), 'in', ids.slice(i, i + 30))));
      out.push(...(await this.decodeSnapshotDocs(collectionName, snap.docs)));
    }
    return out;
  }

  subscribe(collectionName: CollectionName, cursor: number, onChange: (r: PullResult) => void, onError: (e: unknown) => void): () => void {
    const col = this.col(collectionName === 'reviews' ? 'reviewDays' : collectionName);
    const q = query(col, where('serverUpdatedAt', '>', Timestamp.fromMillis(cursor)), orderBy('serverUpdatedAt'));
    return onSnapshot(
      q,
      (snap) => {
        // Applying is idempotent, so the initial snapshot is handled like any other.
        const docs = snap
          .docChanges()
          .filter((c) => c.type !== 'removed' && !c.doc.metadata.hasPendingWrites)
          .map((c) => c.doc);
        if (!docs.length) return;
        void this.decodeSnapshotDocs(collectionName, docs).then(
          (records) => onChange({ records, cursor: docs.reduce((m, d) => Math.max(m, millis(d.get('serverUpdatedAt'))), cursor) }),
          onError,
        );
      },
      onError,
    );
  }
}
