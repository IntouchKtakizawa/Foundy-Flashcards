import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { db } from '@/db/database';
import { bulkAddCards, createDeck } from '@/db/repo';

describe('import transaction', () => {
  const run = (fail: boolean) =>
    db.transaction('rw', db.cards, db.decks, async () => {
      const deck = await createDeck({ name: 'x', description: '', tags: [] });
      await bulkAddCards(deck.id, [{ question: 'q', answer: 'a' }]);
      if (fail) throw new Error('boom');
      return deck;
    });

  it('saves deck and cards together, and nothing on failure', async () => {
    await run(false);
    await expect(run(true)).rejects.toThrow('boom');
    expect(await db.decks.count()).toBe(1);
    expect(await db.cards.count()).toBe(1);
  });
});
