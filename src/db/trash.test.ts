import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from './database';
import { applySrsReview, createCard, createDeck, createFolder, deleteAllData, deleteCards, deleteDeck, deleteFolder } from './repo';
import { listTrash, pruneTrash, restoreTrash } from './trash';
import { createBackup, restoreBackup } from '@/lib/backup/backup';

beforeEach(async () => {
  await db.open();
  await deleteAllData();
});

async function studied() {
  const folder = await createFolder('F');
  const deck = await createDeck({ name: 'D', folderId: folder.id });
  const card = await createCard(deck.id, { question: 'q', answer: 'a' });
  await applySrsReview(card, 3, { sessionId: null, durationMs: 100, retention: 0.9 });
  return { folder, deck, card: (await db.cards.get(card.id))! };
}

describe('recently deleted', () => {
  it('restores a deck with the same IDs, scheduling and history', async () => {
    const { deck, card } = await studied();
    const trashId = (await deleteDeck(deck.id))!;
    expect(await db.cards.count()).toBe(0);
    expect(await restoreTrash(trashId)).toEqual({ decks: 1, cards: 1 });
    expect(await db.cards.get(card.id)).toEqual(card);
    expect((await db.decks.get(deck.id))?.folderId).toBe(deck.folderId);
    expect(await db.reviews.count()).toBe(1);
    expect(await listTrash()).toHaveLength(0);
  });

  it('restores single cards and drops a folder link that no longer exists', async () => {
    const { folder, deck, card } = await studied();
    const cardsTrash = (await deleteCards([card.id]))!;
    await restoreTrash(cardsTrash);
    expect(await db.cards.get(card.id)).toEqual(card);
    const deckTrash = (await deleteDeck(deck.id))!;
    await deleteFolder(folder.id);
    await restoreTrash(deckTrash);
    expect((await db.decks.get(deck.id))?.folderId).toBeNull();
  });

  it('keeps cards in the trash while their deck is deleted', async () => {
    const { deck, card } = await studied();
    const cardsTrash = (await deleteCards([card.id]))!;
    await deleteDeck(deck.id);
    await expect(restoreTrash(cardsTrash)).rejects.toThrow(/deck/i);
    expect(await listTrash()).toHaveLength(2);
  });

  it('prunes only expired entries', async () => {
    const { deck } = await studied();
    await deleteDeck(deck.id);
    await pruneTrash(Date.now() + 29 * 86_400_000);
    expect(await listTrash()).toHaveLength(1);
    await pruneTrash(Date.now() + 31 * 86_400_000);
    expect(await listTrash()).toHaveLength(0);
  });

  it('keeps the share link and origin through a replace restore', async () => {
    const { deck } = await studied();
    const share = { slug: 's', visibility: 'unlisted' as const, subject: '', publishedAt: 1 };
    const origin = { slug: 'o', title: 't', authorName: 'n', savedAt: 1 };
    await db.decks.update(deck.id, { share, origin });
    const backup = await createBackup();
    await restoreBackup(backup, 'replace');
    expect(await db.decks.get(deck.id)).toMatchObject({ share, origin });
    await restoreBackup(backup, 'merge');
    const copies = (await db.decks.toArray()).filter((d) => d.id !== deck.id);
    expect(copies[0].share).toBeUndefined(); // a copy must never overwrite the published deck
  });
});
