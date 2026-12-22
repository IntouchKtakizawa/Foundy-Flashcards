import { beforeEach, describe, expect, it } from 'vitest';
import { db } from './database';
import {
  applySrsReview,
  bulkEditTags,
  createCard,
  createDeck,
  createFolder,
  deleteAllData,
  deleteCards,
  deleteFolderWithUndo,
  logReview,
  mergeDecksWithUndo,
  resetCardProgressWithUndo,
  saveCardEdits,
  setCardsFlag,
  updateCard,
} from './repo';
import { listTrash, restoreTrash } from './trash';
import { toForm, toInput } from '@/components/card/draft';

const get = async (id: string) => (await db.cards.get(id))!;

async function seed() {
  const deck = await createDeck({ name: 'A' });
  const card = await createCard(deck.id, { question: 'q', answer: 'a', tags: ['Old'] });
  await applySrsReview(card, 3, { sessionId: null, durationMs: 1, retention: 0.9 });
  return { deck, card: await get(card.id) };
}

beforeEach(async () => {
  await deleteAllData();
});

describe('bulk edits', () => {
  it('edits tags and flags without touching progress', async () => {
    const { card } = await seed();
    expect(await bulkEditTags([card.id], ['New', 'old'], [])).toBe(1);
    expect((await get(card.id)).tags).toEqual(['Old', 'New']);
    await bulkEditTags([card.id], [], ['OLD']);
    await setCardsFlag([card.id], true);
    const after = await get(card.id);
    expect(after.tags).toEqual(['New']);
    expect(after.flagged).toBe(1);
    expect([after.srs, after.due]).toEqual([card.srs, card.due]);
  });

  it('saves only untouched-by-others fields', async () => {
    const { card } = await seed();
    const base = toInput(toForm(card));
    await updateCard(card.id, { question: 'from sync' });
    expect(await saveCardEdits(card.id, base, { answer: 'mine' })).toEqual({ status: 'saved' });
    expect(await get(card.id)).toMatchObject({ question: 'from sync', answer: 'mine', srs: card.srs });
    expect(await saveCardEdits(card.id, base, { question: 'mine', hint: 'h' })).toEqual({ status: 'conflict', fields: ['question'] });
    expect(await get(card.id)).toMatchObject({ question: 'from sync', hint: '' });
    expect(await saveCardEdits('nope', base, { hint: 'h' })).toEqual({ status: 'missing' });
  });

  it('undoes a progress reset, except for cards reviewed since', async () => {
    const { deck, card } = await seed();
    const other = await createCard(deck.id, { question: '2', answer: '2' });
    await applySrsReview(other, 3, { sessionId: null, durationMs: 1, retention: 0.9 });
    const undo = await resetCardProgressWithUndo([card.id, other.id]);
    await applySrsReview(await get(other.id), 1, { sessionId: null, durationMs: 1, retention: 0.9 });
    const reviewed = await get(other.id);
    expect(await undo()).toBe(1);
    expect((await get(card.id)).srs).toEqual(card.srs);
    expect((await get(other.id)).srs).toEqual(reviewed.srs);
  });
});

describe('reversible merge and folder delete', () => {
  it('puts decks, cards and history back', async () => {
    const { deck: a, card } = await seed();
    const b = await createDeck({ name: 'B', tags: ['keep'] });
    const c = await createCard(b.id, { question: 'b1', answer: 'b1' });
    const gone = await createCard(b.id, { question: 'b2', answer: 'b2' });
    await logReview({ cardId: c.id, deckId: b.id, sessionId: null, mode: 'classic', correct: true, durationMs: 1 });
    const trashedCard = (await deleteCards([gone.id]))!;

    const { moved, undo } = await mergeDecksWithUndo(a.id, [b.id]);
    expect(moved).toBe(1);
    expect((await listTrash()).some((e) => e.label === 'B (merged into A)')).toBe(true);
    await undo();

    expect(await db.decks.get(b.id)).toMatchObject({ name: 'B', tags: ['keep'] });
    expect(await get(c.id)).toMatchObject({ deckId: b.id, position: c.position });
    expect((await get(card.id)).deckId).toBe(a.id);
    expect(await db.reviews.where('deckId').equals(b.id).count()).toBe(1);
    await restoreTrash(trashedCard);
    expect((await get(gone.id)).deckId).toBe(b.id);
  });

  it('recreates a folder with its decks', async () => {
    const folder = await createFolder('F');
    const deck = await createDeck({ name: 'D', folderId: folder.id });
    const undo = await deleteFolderWithUndo(folder.id);
    expect((await db.decks.get(deck.id))!.folderId).toBeNull();
    await undo();
    expect((await db.folders.get(folder.id))!.name).toBe('F');
    expect((await db.decks.get(deck.id))!.folderId).toBe(folder.id);
  });
});
