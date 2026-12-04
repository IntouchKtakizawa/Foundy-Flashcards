import { afterEach, describe, expect, it } from 'vitest';
import { FoundyDB } from '@/db/database';
import { newSrsState, schedule } from '@/lib/srs/fsrs';
import type { Deck, Flashcard } from '@/types';
import { cardKey, getMigrationDecision, previewMigration, runMigration, setMigrationDecision } from './migration';
import { DIRTY_MAIN } from './types';

const dbs: FoundyDB[] = [];
async function make(sync: boolean) {
  const d = new FoundyDB(`mig-${Math.random()}`, { sync });
  await d.open();
  dbs.push(d);
  return d;
}
afterEach(async () => {
  for (const d of dbs.splice(0)) {
    d.close();
    await d.delete();
  }
});

const deck = (id: string, name: string): Deck => ({ id, name, description: '', color: 'teal', icon: 'flask', folderId: null, tags: [], archived: 0, createdAt: 1, updatedAt: 1, lastStudiedAt: null, lastOpenedAt: null });
function card(id: string, deckId: string, q: string, a = 'ans', position = 0): Flashcard {
  const srs = newSrsState(1);
  return { id, deckId, question: q, answer: a, explanation: '', hint: '', tags: [], aliases: [], questionImage: null, answerImage: null, position, flagged: 0, srs, due: srs.due, createdAt: 1, updatedAt: 1 };
}

async function seedGuest(guest: FoundyDB) {
  await guest.decks.bulkAdd([deck('g-bio', 'Biology'), deck('g-chem', 'Chemistry')]);
  const reviewed = card('g1', 'g-bio', 'What is ATP?', 'Energy currency', 0);
  reviewed.srs = schedule(reviewed.srs, 3, Date.now(), 0.9);
  reviewed.due = reviewed.srs.due;
  await guest.cards.bulkAdd([reviewed, card('g2', 'g-bio', 'Ribosome?', 'Makes proteins', 1), card('g3', 'g-chem', 'H2O?', 'Water', 0)]);
  await guest.reviews.add({ id: 'r1', cardId: 'g1', deckId: 'g-bio', sessionId: 's1', mode: 'srs', correct: true, grade: 3, durationMs: 1000, reviewedAt: Date.now(), prevState: 0, scheduledDays: 1 });
  await guest.sessions.add({ id: 's1', deckIds: ['g-bio'], mode: 'srs', startedAt: 1, endedAt: 2, durationMs: 1, total: 1, correct: 1, incorrect: 0, missedCardIds: [] });
  await guest.preferences.put({ id: 'preferences', dailyTarget: 77 } as never);
}

describe('guest → account migration', () => {
  it('matches cards ignoring case, spacing, punctuation and emphasis', () => {
    expect(cardKey({ question: 'What is **ATP**?', answer: 'Energy  currency.' })).toBe(cardKey({ question: 'what is ATP', answer: 'energy currency' }));
    expect(cardKey({ question: 'What is ATP?', answer: 'x' })).not.toBe(cardKey({ question: 'What is ADP?', answer: 'x' }));
  });

  it('previews a fresh account as all-new', async () => {
    const guest = await make(false);
    const account = await make(true);
    await seedGuest(guest);
    const p = await previewMigration(guest, account);
    expect(p.totals).toMatchObject({ decks: 2, newDecks: 2, cards: 3, newCards: 3, duplicateCards: 0, reviews: 1, sessions: 1 });
  });

  it('copies decks, cards, progress and history without touching the guest library', async () => {
    const guest = await make(false);
    const account = await make(true);
    await seedGuest(guest);
    const before = JSON.stringify(await guest.cards.toArray());
    const s = await runMigration(guest, account);
    expect(s).toMatchObject({ decksCreated: 2, cardsAdded: 3, reviews: 1, sessions: 1 });
    expect((await account.cards.get('g1'))!.srs.reps).toBe(1);
    expect((await account.preferences.get('preferences'))!.dailyTarget).toBe(77);
    // Queued for upload.
    expect((await account.decks.get('g-bio'))!._dirty).toBe(DIRTY_MAIN);
    // Guest untouched.
    expect(JSON.stringify(await guest.cards.toArray())).toBe(before);
    expect(await guest.decks.count()).toBe(2);
  });

  it('is safe to run twice (no duplicates)', async () => {
    const guest = await make(false);
    const account = await make(true);
    await seedGuest(guest);
    await runMigration(guest, account);
    const p = await previewMigration(guest, account);
    expect(p.totals.newCards).toBe(0);
    const s = await runMigration(guest, account);
    expect(s.cardsAdded).toBe(0);
    expect(await account.cards.count()).toBe(3);
    expect(await account.reviews.count()).toBe(1);
    expect(await account.sessions.count()).toBe(1);
  });

  it('merges into a same-named deck and skips duplicate cards, keeping the more recent progress', async () => {
    const guest = await make(false);
    const account = await make(true);
    await seedGuest(guest);
    // The account already has "biology" (from another device) with the same ATP card, never studied.
    await account.decks.add(deck('a-bio', 'biology'));
    await account.cards.add(card('a1', 'a-bio', 'what is atp', 'energy currency', 0));
    const p = await previewMigration(guest, account, 'merge');
    const bio = p.decks.find((d) => d.guestDeckId === 'g-bio')!;
    expect(bio).toMatchObject({ kind: 'merge', targetDeckId: 'a-bio', duplicateCards: 1 });

    const s = await runMigration(guest, account, 'merge');
    expect(s).toMatchObject({ decksCreated: 1, decksMerged: 1, cardsAdded: 2, cardsSkipped: 1, progressUpdated: 1 });
    expect(await account.cards.where('deckId').equals('a-bio').count()).toBe(2);
    expect((await account.cards.get('a1'))!.srs.reps).toBe(1);
    // The review now points at the account's card.
    expect((await account.reviews.get('r1'))!.cardId).toBe('a1');
  });

  it('"copy" mode imports same-named decks separately', async () => {
    const guest = await make(false);
    const account = await make(true);
    await seedGuest(guest);
    await account.decks.add(deck('a-bio', 'Biology'));
    const s = await runMigration(guest, account, 'copy');
    expect(s.decksCreated).toBe(2);
    expect(await account.decks.count()).toBe(3);
  });

  it('remembers the decision', async () => {
    const account = await make(true);
    expect(await getMigrationDecision(account)).toBeNull();
    await setMigrationDecision(account, 'dismissed');
    expect(await getMigrationDecision(account)).toBe('dismissed');
  });
});
