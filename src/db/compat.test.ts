/**
 * Data-compatibility guard: databases written by every earlier schema version
 * must open with all records, IDs, scheduling and history intact.
 */
import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { describe, expect, it } from 'vitest';
import { FoundyDB } from './database';

const V1 = {
  decks: 'id, name, folderId, archived, updatedAt, lastStudiedAt, lastOpenedAt, *tags',
  cards: 'id, deckId, due, flagged, updatedAt, *tags',
  folders: 'id, name',
  reviews: 'id, cardId, deckId, sessionId, reviewedAt, mode',
  sessions: 'id, startedAt, mode',
  preferences: 'id',
  imports: 'id, createdAt, deckId',
  meta: 'key',
};
const V2 = { cards: 'id, deckId, due, flagged, updatedAt, *tags, [deckId+position], [deckId+due]' };
const V3 = {
  decks: V1.decks + ', _dirty',
  cards: V2.cards + ', _dirty',
  folders: 'id, name, _dirty',
  reviews: V1.reviews + ', _dirty',
  sessions: V1.sessions + ', _dirty',
  preferences: 'id, _dirty',
  imports: V1.imports + ', _dirty',
  sharedRefs: 'slug, openedAt, savedDeckId, _dirty',
  tombstones: '[table+id], table',
  syncState: 'key',
  pendingRemote: '[collection+id]',
  conflicts: 'id, at',
  snapshots: 'id, createdAt',
};

const srs = { due: 5000, stability: 12.5, difficulty: 4.2, scheduledDays: 9, learningSteps: 0, reps: 7, lapses: 1, state: 2, lastReview: 4000 };
const fixture = {
  folders: [{ id: 'f1', name: 'Languages', color: 'teal', createdAt: 1, updatedAt: 2 }],
  decks: [{ id: 'd1', name: 'Thai', description: 'x', color: 'orange', icon: 'languages', folderId: 'f1', tags: ['a'], archived: 0, createdAt: 1, updatedAt: 2, lastStudiedAt: 3, lastOpenedAt: 4, share: { slug: 's1', visibility: 'unlisted', subject: '', publishedAt: 9 } }],
  cards: [{ id: 'c1', deckId: 'd1', question: 'q', answer: 'a', explanation: 'e', hint: 'h', tags: [], aliases: ['b'], questionImage: null, answerImage: null, position: 0, flagged: 1, srs, due: 5000, createdAt: 1, updatedAt: 2 }],
  reviews: [{ id: 'r1', cardId: 'c1', deckId: 'd1', sessionId: 's1', mode: 'srs', correct: true, grade: 3, durationMs: 900, reviewedAt: 4000, prevState: 1, scheduledDays: 9 }],
  sessions: [{ id: 's1', deckIds: ['d1'], mode: 'srs', startedAt: 3900, endedAt: 4100, durationMs: 200, total: 1, correct: 1, incorrect: 0, missedCardIds: [] }],
  preferences: [{ id: 'preferences', theme: 'dark', accent: 'foundy', dailyTarget: 55 }],
  imports: [{ id: 'i1', source: 'x', format: 'text', deckId: 'd1', imported: 1, skipped: 0, createdAt: 1 }],
};

async function seed(name: string, version: 1 | 2 | 3) {
  const old = new Dexie(name);
  old.version(1).stores(V1);
  if (version >= 2) old.version(2).stores(V2);
  if (version >= 3) old.version(3).stores(V3);
  await old.open();
  for (const [table, rows] of Object.entries(fixture)) await old.table(table).bulkAdd(structuredClone(rows));
  old.close();
}

describe.each([1, 2, 3] as const)('database written by schema v%i', (version) => {
  it('opens with every record and field unchanged', async () => {
    const name = `compat-v${version}`;
    await seed(name, version);
    const db = new FoundyDB(name);
    await db.open();
    for (const [table, rows] of Object.entries(fixture)) {
      const stored = await db.table(table).toArray();
      expect(stored).toHaveLength(rows.length);
      // toMatchObject: migrations may add bookkeeping, never change or drop fields.
      expect(stored[0]).toMatchObject(rows[0]);
    }
    db.close();
  });
});
