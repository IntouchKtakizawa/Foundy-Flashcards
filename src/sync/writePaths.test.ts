import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import * as database from '@/db/database';
import {
  applySrsReview,
  bulkAddCards,
  createCard,
  createDeck,
  createFolder,
  deleteAllData,
  deleteCards,
  deleteDeck,
  duplicateDeck,
  logReview,
  mergeDecks,
  mergeDecksWithUndo,
  moveCardsToDeck,
  reorderCards,
  resetStudyStatistics,
  savePreferences,
  setCardFlag,
  touchDeckOpened,
  updateCard,
  updateDeck,
} from '@/db/repo';
import { createBackup, importDeckFile, restoreBackup } from '@/lib/backup/backup';
import { DIRTY_MAIN, DIRTY_PROGRESS } from './types';

/**
 * Every way the app writes data must reach the cloud. These tests run the
 * real repo/backup functions against an account workspace and check that each
 * write is queued (dirty flag) or recorded (tombstone).
 */

const db = () => database.db;
const settle = () => new Promise((r) => setTimeout(r, 30));
async function markAllClean() {
  for (const t of ['decks', 'cards', 'folders', 'reviews', 'sessions', 'imports', 'preferences', 'sharedRefs']) {
    await db().table(t).toCollection().modify((r: Record<string, unknown>) => void (r._dirty = 0));
  }
  // The modify above is itself tracked, so reset again through a raw update path.
  for (const t of ['decks', 'cards', 'folders', 'reviews', 'sessions', 'imports', 'preferences', 'sharedRefs']) {
    const rows = await db().table(t).toArray();
    for (const r of rows) await (await import('./tracking')).runSystemTx(db(), [t], () => db().table(t).update(t === 'sharedRefs' ? r.slug : r.id, { _dirty: 0 }));
  }
  await db().tombstones.clear();
}

beforeAll(async () => {
  await database.switchWorkspace('write-path-user');
});

afterAll(async () => {
  await database.switchWorkspace(null);
  await database.deleteAccountCache('write-path-user');
});

beforeEach(async () => {
  await deleteAllData();
  await settle();
  await db().tombstones.clear();
});

describe('account workspace change capture', () => {
  it('uses an isolated, tracked database', () => {
    expect(db().name).toBe(database.accountDbName('write-path-user'));
    expect(db().syncEnabled).toBe(true);
  });

  it('marks created decks, cards and folders as dirty', async () => {
    const folder = await createFolder('Science');
    const deck = await createDeck({ name: 'Bio', folderId: folder.id });
    const c = await createCard(deck.id, { question: 'q', answer: 'a' });
    await bulkAddCards(deck.id, [{ question: 'q2', answer: 'a2' }]);
    expect((await db().folders.get(folder.id))!._dirty).toBe(DIRTY_MAIN);
    expect((await db().decks.get(deck.id))!._dirty).toBe(DIRTY_MAIN);
    expect((await db().cards.get(c.id))!._dirty).toBe(DIRTY_MAIN | DIRTY_PROGRESS);
    expect(await db().cards.where('_dirty').above(0).count()).toBe(2);
  });

  it('separates content edits from progress changes', async () => {
    const deck = await createDeck({ name: 'Bio' });
    const c = await createCard(deck.id, { question: 'q', answer: 'a' });
    await markAllClean();

    await updateCard(c.id, { question: 'edited' });
    expect((await db().cards.get(c.id))!._dirty).toBe(DIRTY_MAIN);
    await markAllClean();

    await setCardFlag(c.id, true);
    expect((await db().cards.get(c.id))!._dirty).toBe(DIRTY_PROGRESS);
    await markAllClean();

    await applySrsReview((await db().cards.get(c.id))!, 3, { sessionId: null, durationMs: 1000, retention: 0.9 });
    expect((await db().cards.get(c.id))!._dirty).toBe(DIRTY_PROGRESS);
    expect(await db().reviews.where('_dirty').above(0).count()).toBe(1);
  });

  it('captures deck updates, reorders, moves and merges', async () => {
    const a = await createDeck({ name: 'A' });
    const b = await createDeck({ name: 'B' });
    const [c1, c2] = [await createCard(a.id, { question: '1', answer: '1' }), await createCard(a.id, { question: '2', answer: '2' })];
    await markAllClean();

    await updateDeck(a.id, { name: 'A2' });
    expect((await db().decks.get(a.id))!._dirty).toBe(DIRTY_MAIN);
    await reorderCards(a.id, [c2.id, c1.id]);
    expect((await db().cards.get(c1.id))!._dirty! & DIRTY_MAIN).toBe(DIRTY_MAIN);
    await markAllClean();

    await moveCardsToDeck([c1.id], b.id);
    expect((await db().cards.get(c1.id))!._dirty! & DIRTY_MAIN).toBe(DIRTY_MAIN);
    await markAllClean();

    await mergeDecks(b.id, [a.id]);
    await settle();
    expect((await db().cards.get(c2.id))!._dirty! & DIRTY_MAIN).toBe(DIRTY_MAIN);
    expect(await db().tombstones.get(['decks', a.id])).toBeTruthy();
  });

  it('records the deck deletion when a merge runs inside another transaction', async () => {
    const a = await createDeck({ name: 'A' });
    const b = await createDeck({ name: 'B' });
    await createCard(a.id, { question: 'q', answer: 'a' });
    await markAllClean();
    await mergeDecksWithUndo(b.id, [a.id]);
    await settle();
    expect(await db().tombstones.get(['decks', a.id])).toBeTruthy();
  });

  it('leaves a shared deck record untouched when a card is deleted', async () => {
    const deck = await createDeck({ name: 'Shared' });
    await updateDeck(deck.id, { share: { slug: 's', visibility: 'unlisted', subject: '', publishedAt: 1 } });
    const card = await createCard(deck.id, { question: 'q', answer: 'a' });
    await markAllClean();
    const before = await db().decks.get(deck.id);
    await deleteCards([card.id]);
    await settle();
    // Decks sync as whole records: a bump here could overwrite a newer rename elsewhere.
    expect(await db().decks.get(deck.id)).toEqual(before);
  });

  it('does not queue an upload for opening a deck', async () => {
    const deck = await createDeck({ name: 'Bio' });
    await markAllClean();
    await touchDeckOpened(deck.id);
    expect((await db().decks.get(deck.id))!._dirty).toBe(0);
  });

  it('records tombstones for deleted decks, their cards and reviews', async () => {
    const deck = await createDeck({ name: 'Bio' });
    const c = await createCard(deck.id, { question: 'q', answer: 'a' });
    await logReview({ cardId: c.id, deckId: deck.id, sessionId: null, mode: 'classic', correct: true, durationMs: 5 });
    await deleteDeck(deck.id);
    await settle();
    const tombs = await db().tombstones.toArray();
    expect(tombs.map((t) => t.table).sort()).toEqual(['cards', 'decks', 'reviews']);
    expect(tombs.find((t) => t.table === 'reviews')!.reviewedAt).toBeTypeOf('number');
  });

  it('records tombstones for card deletes, statistics resets and full wipes', async () => {
    const deck = await createDeck({ name: 'Bio' });
    const c = await createCard(deck.id, { question: 'q', answer: 'a' });
    await logReview({ cardId: c.id, deckId: deck.id, sessionId: null, mode: 'classic', correct: true, durationMs: 5 });
    await markAllClean();

    await resetStudyStatistics();
    await settle();
    expect(await db().tombstones.where('table').equals('reviews').count()).toBe(1);
    expect((await db().cards.get(c.id))!._dirty! & DIRTY_PROGRESS).toBe(DIRTY_PROGRESS);

    await deleteCards([c.id]);
    await settle();
    expect(await db().tombstones.get(['cards', c.id])).toBeTruthy();

    await savePreferences({ dailyTarget: 10 });
    await deleteAllData();
    await settle();
    expect(await db().tombstones.get(['decks', deck.id])).toBeTruthy();
    expect(await db().tombstones.get(['preferences', 'preferences'])).toBeTruthy();
  });

  it('queues duplicated decks as new records without copying sharing settings', async () => {
    const deck = await createDeck({ name: 'Bio' });
    await updateDeck(deck.id, { share: { slug: 'bio-x1y2z3', visibility: 'public', subject: 'Biology', publishedAt: 1 } });
    await createCard(deck.id, { question: 'q', answer: 'a' });
    await markAllClean();
    const copy = (await duplicateDeck(deck.id))!;
    expect((await db().decks.get(copy.id))!._dirty).toBe(DIRTY_MAIN);
    expect((await db().decks.get(copy.id))!.share ?? null).toBeNull();
    expect(await db().cards.where('deckId').equals(copy.id).filter((c) => c._dirty === 3).count()).toBe(1);
  });

  it('captures backup restores (merge and replace) and deck imports, without leaking sync fields into backups', async () => {
    const deck = await createDeck({ name: 'Bio' });
    await createCard(deck.id, { question: 'q', answer: 'a' });
    const backup = await createBackup();
    expect(JSON.stringify(backup)).not.toContain('_dirty');
    await markAllClean();

    await restoreBackup(backup, 'merge');
    expect(await db().decks.where('_dirty').above(0).count()).toBe(1);
    await markAllClean();

    await restoreBackup(backup, 'replace');
    await settle();
    // The replace deleted and re-created the deck with the same id; the engine
    // drops that tombstone at push time (see engine.test "stale tombstone").
    expect(await db().decks.where('_dirty').above(0).count()).toBe(1);

    const { deckId } = await importDeckFile({ format: 'foundy-deck', schemaVersion: 1, appVersion: 'x', exportedAt: '', deck: { name: 'Imported', description: '', color: 'teal', icon: 'book', tags: [] }, cards: [{ question: 'iq', answer: 'ia', explanation: '', hint: '', tags: [], aliases: [], questionImage: null, answerImage: null }] }, false);
    expect((await db().decks.get(deckId))!._dirty).toBe(DIRTY_MAIN);
  });
});
