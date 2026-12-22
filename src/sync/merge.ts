import { newSrsState } from '@/lib/srs/fsrs';
import { DEFAULT_PREFERENCES, type Flashcard } from '@/types';
import { DECK_ACTIVITY_FIELDS, PROGRESS_FIELDS, deepEqual, stripSyncFields } from './tracking';
import { DIRTY_MAIN, DIRTY_PROGRESS, type CollectionName, type RemoteRecord, type SyncedTable } from './types';

/**
 * Pure mapping and merge rules between local records and cloud records.
 * Kept free of I/O so every conflict rule is unit-tested.
 *
 * Conflict policy (per record, and per group for cards):
 *  - Every change carries a logical modification time (`_lm` / `_lmP`).
 *  - The newer version wins. Equal times mean "same version".
 *  - A delete is a version too: an edit made after a delete brings the
 *    record back; an edit made before it is removed with it.
 *  - When a local, not-yet-uploaded edit loses, it is saved to the
 *    `conflicts` table so the learner can restore it. Nothing is dropped silently.
 *  - Deck "last opened / last studied" times always merge with max().
 */

type Rec = Record<string, unknown>;

export const TABLE_TO_COLLECTION: Record<SyncedTable, CollectionName> = {
  decks: 'decks',
  cards: 'cards',
  folders: 'folders',
  reviews: 'reviews',
  sessions: 'sessions',
  imports: 'imports',
  preferences: 'settings',
  sharedRefs: 'sharedRefs',
};

export const COLLECTION_TO_TABLE: Record<CollectionName, SyncedTable> = {
  decks: 'decks',
  cards: 'cards',
  progress: 'cards',
  folders: 'folders',
  reviews: 'reviews',
  sessions: 'sessions',
  imports: 'imports',
  settings: 'preferences',
  sharedRefs: 'sharedRefs',
};

/** Primary key field of each local table. */
export function keyOf(table: SyncedTable, rec: Rec): string {
  return String(table === 'sharedRefs' ? rec.slug : rec.id);
}

/* ------------------------------ local → cloud ----------------------------- */

const progressSet = new Set<string>(PROGRESS_FIELDS);

/** Card content (everything except progress) as stored in the cloud. */
export function cardContent(card: Rec): Rec {
  const out: Rec = {};
  for (const [k, v] of Object.entries(stripSyncFields(card))) if (!progressSet.has(k)) out[k] = v;
  return out;
}

export function cardProgress(card: Rec): Rec {
  return { deckId: card.deckId, srs: card.srs, due: card.due, flagged: card.flagged ?? 0 };
}

/** Build the cloud records for the dirty groups of one local record. */
export function toRemote(table: SyncedTable, rec: Rec): Array<{ collection: CollectionName; record: RemoteRecord }> {
  const dirty = (rec._dirty as number) | 0;
  const id = keyOf(table, rec);
  const out: Array<{ collection: CollectionName; record: RemoteRecord }> = [];
  if (table === 'cards') {
    if (dirty & DIRTY_MAIN) out.push({ collection: 'cards', record: { id, lm: (rec._lm as number) ?? 0, deleted: false, data: cardContent(rec) } });
    if (dirty & DIRTY_PROGRESS) out.push({ collection: 'progress', record: { id, lm: (rec._lmP as number) ?? 0, deleted: false, data: cardProgress(rec) } });
    return out;
  }
  if (dirty & DIRTY_MAIN) out.push({ collection: TABLE_TO_COLLECTION[table], record: { id, lm: (rec._lm as number) ?? 0, deleted: false, data: stripSyncFields(rec) } });
  return out;
}

/* ------------------------------ cloud → local ----------------------------- */

export type Decision =
  | { type: 'noop' }
  /** Remote matches what we uploaded: just clear the dirty bit(s). */
  | { type: 'clean'; bits: number }
  | { type: 'put'; record: Rec; conflict: Rec | null }
  | { type: 'patch'; patch: Rec; conflict: Rec | null }
  | { type: 'delete'; conflict: Rec | null }
  /** Progress arrived before its card; keep it until the card shows up. */
  | { type: 'stash' };

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const strArr = (v: unknown): string[] => (Array.isArray(v) ? v.filter(isStr) : []);

/** Defensive normalisation of cloud data before it reaches IndexedDB. */
export function normalise(table: SyncedTable, data: Rec): Rec {
  const r: Rec = { ...stripSyncFields(data) };
  if (table === 'cards') {
    r.question = isStr(r.question) ? r.question : '';
    r.answer = isStr(r.answer) ? r.answer : '';
    r.explanation = isStr(r.explanation) ? r.explanation : '';
    r.hint = isStr(r.hint) ? r.hint : '';
    r.tags = strArr(r.tags);
    r.aliases = strArr(r.aliases);
    r.questionImage = isStr(r.questionImage) ? r.questionImage : null;
    r.answerImage = isStr(r.answerImage) ? r.answerImage : null;
    r.position = isNum(r.position) ? r.position : 0;
  } else if (table === 'decks') {
    r.tags = strArr(r.tags);
    r.archived = r.archived ? 1 : 0;
    r.folderId = isStr(r.folderId) ? r.folderId : null;
    r.lastOpenedAt = isNum(r.lastOpenedAt) ? r.lastOpenedAt : null;
    r.lastStudiedAt = isNum(r.lastStudiedAt) ? r.lastStudiedAt : null;
  } else if (table === 'preferences') {
    return { ...DEFAULT_PREFERENCES, ...r, id: 'preferences' };
  }
  return r;
}

function maxNullable(a: unknown, b: unknown): number | null {
  const x = isNum(a) ? a : null;
  const y = isNum(b) ? b : null;
  if (x === null) return y;
  if (y === null) return x;
  return Math.max(x, y);
}

/** Fields compared to decide whether a losing local edit really differed. */
function comparable(table: SyncedTable, rec: Rec): Rec {
  const base = table === 'cards' ? cardContent(rec) : stripSyncFields(rec);
  const out: Rec = {};
  for (const [k, v] of Object.entries(base)) {
    if (k === 'updatedAt' || (table === 'decks' && (DECK_ACTIVITY_FIELDS as readonly string[]).includes(k))) continue;
    out[k] = v;
  }
  return out;
}

/** Merge a remote main record (or card content) into the local record. */
export function decideMain(table: SyncedTable, local: Rec | undefined, remote: RemoteRecord, keepsLocalOnly?: (value: unknown) => boolean): Decision {
  if (!local) {
    if (remote.deleted || !remote.data) return { type: 'noop' };
    const record = normalise(table, remote.data);
    record._lm = remote.lm;
    record._dirty = 0;
    if (table === 'cards') {
      const created = isNum(record.createdAt) ? record.createdAt : Date.now();
      const srs = newSrsState(created);
      record.srs = srs;
      record.due = srs.due;
      record.flagged = 0;
      record._lmP = 0;
    }
    return { type: 'put', record, conflict: null };
  }

  const localLm = (local._lm as number) ?? 0;
  const localDirty = ((local._dirty as number) | 0) & DIRTY_MAIN;

  if (remote.lm <= localLm) {
    if (localDirty && remote.lm === localLm && !remote.deleted) return { type: 'clean', bits: DIRTY_MAIN };
    if (table === 'decks' && !remote.deleted && remote.data) {
      const patch: Rec = {};
      for (const f of DECK_ACTIVITY_FIELDS) {
        const m = maxNullable(local[f], remote.data[f]);
        if (m !== local[f]) patch[f] = m;
      }
      if (Object.keys(patch).length) return { type: 'patch', patch, conflict: null };
    }
    return { type: 'noop' };
  }

  // Remote is newer.
  if (remote.deleted || !remote.data) return { type: 'delete', conflict: localDirty ? local : null };

  const record = normalise(table, remote.data);
  if (table === 'cards') {
    // A null for an image the cloud could never hold is not a removal.
    for (const f of ['questionImage', 'answerImage']) if (record[f] === null && keepsLocalOnly?.(local[f])) record[f] = local[f];
  }
  const conflict = localDirty && !deepEqual(comparable(table, local), comparable(table, record)) ? local : null;
  record._lm = remote.lm;
  record._dirty = ((local._dirty as number) | 0) & ~DIRTY_MAIN;
  if (table === 'cards') {
    // Keep this device's progress; it merges separately.
    for (const f of PROGRESS_FIELDS) record[f] = local[f];
    record._lmP = local._lmP ?? 0;
  }
  if (table === 'decks') {
    for (const f of DECK_ACTIVITY_FIELDS) record[f] = maxNullable(local[f], record[f]);
  }
  return { type: 'put', record, conflict };
}

/** Merge remote card progress into the local card. */
export function decideProgress(local: Rec | undefined, remote: RemoteRecord): Decision {
  if (remote.deleted || !remote.data) return { type: 'noop' };
  if (!local) return { type: 'stash' };
  const localLm = (local._lmP as number) ?? 0;
  const localDirty = ((local._dirty as number) | 0) & DIRTY_PROGRESS;
  if (remote.lm <= localLm) {
    if (localDirty && remote.lm === localLm) return { type: 'clean', bits: DIRTY_PROGRESS };
    return { type: 'noop' };
  }
  const d = remote.data;
  const srs = (d.srs && typeof d.srs === 'object' ? d.srs : local.srs) as Flashcard['srs'];
  return {
    type: 'patch',
    patch: {
      srs,
      due: isNum(d.due) ? d.due : srs.due,
      flagged: d.flagged ? 1 : 0,
      _lmP: remote.lm,
      _dirty: ((local._dirty as number) | 0) & ~DIRTY_PROGRESS,
    },
    conflict: null,
  };
}

/** Short human label for a conflict entry. */
export function conflictLabel(table: SyncedTable, rec: Rec): string {
  if (table === 'cards') return `Card: ${String(rec.question ?? '').slice(0, 80)}`;
  if (table === 'decks') return `Deck: ${String(rec.name ?? '')}`;
  if (table === 'folders') return `Folder: ${String(rec.name ?? '')}`;
  if (table === 'preferences') return 'Settings';
  return table;
}
