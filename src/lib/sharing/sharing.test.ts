import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '@/db/database';
import { createCard, createDeck, deleteAllData } from '@/db/repo';
import { schedule } from '@/lib/srs/fsrs';
import { findSavedCopies, recordSharedOpen, saveSharedCopy, type SharedDeckMeta } from './library';
import {
  checkPublishable,
  chunkCards,
  isValidSlug,
  makeSlug,
  matchesSearch,
  primarySearchToken,
  searchTokens,
  shareUrl,
  slugify,
  toSharedCard,
  type SharedCard,
} from './shared';

describe('share links', () => {
  it('makes readable, URL-safe, unique slugs', () => {
    expect(slugify('Biology – Cell Structure!')).toBe('biology-cell-structure');
    expect(slugify('Ökologie & Évolution')).toBe('okologie-evolution');
    expect(slugify('!!!')).toBe('deck');
    const a = makeSlug('Biology Cell Structure');
    const b = makeSlug('Biology Cell Structure');
    expect(a).toMatch(/^biology-cell-structure-[a-z0-9]{14}$/);
    expect(a).not.toBe(b);
    expect(isValidSlug(a)).toBe(true);
    expect(isValidSlug('../etc')).toBe(false);
  });

  it('builds hash links that work on static hosts', () => {
    expect(shareUrl('bio-abc123', 'https://example.org/Foundy-Flashcards/')).toBe('https://example.org/Foundy-Flashcards/#/deck/bio-abc123');
    expect(shareUrl('bio-abc123', 'https://foundyflashcards.com')).toBe('https://foundyflashcards.com/#/deck/bio-abc123');
  });
});

describe('search', () => {
  it('indexes word prefixes from title, subject and tags', () => {
    const t = searchTokens('Cell Structure', 'Biology', ['mitosis'], 'Organelles and membranes');
    for (const tok of ['ce', 'cell', 'struct', 'bio', 'biology', 'mit', 'mitosis', 'organelles']) expect(t).toContain(tok);
    expect(t).not.toContain('and');
  });

  it('queries one token on the server and filters the rest locally', () => {
    expect(primarySearchToken('the cell structure')).toBe('structure');
    const deck = { title: 'Cell Structure', subject: 'Biology', tags: ['mitosis'], description: '' };
    expect(matchesSearch(deck, 'cell bio')).toBe(true);
    expect(matchesSearch(deck, 'cell chemistry')).toBe(false);
  });
});

describe('published content', () => {
  it('never includes the owner’s study progress', async () => {
    await deleteAllData();
    const deck = await createDeck({ name: 'Bio' });
    const c = await createCard(deck.id, { question: 'q', answer: 'a' });
    const studied = { ...c, srs: schedule(c.srs, 4, Date.now(), 0.9), flagged: 1 as const };
    const shared = toSharedCard(studied) as unknown as Record<string, unknown>;
    expect(shared.srs).toBeUndefined();
    expect(shared.due).toBeUndefined();
    expect(shared.flagged).toBeUndefined();
    expect(shared.deckId).toBeUndefined();
  });

  it('splits large decks into documents under the size limit', () => {
    const big: SharedCard[] = Array.from({ length: 600 }, (_, i) => ({ id: String(i), question: 'q'.repeat(2000), answer: 'a', explanation: '', hint: '', tags: [], aliases: [], questionImage: null, answerImage: null }));
    const chunks = chunkCards(big);
    expect(chunks.flat()).toHaveLength(600);
    for (const ch of chunks) expect(JSON.stringify(ch).length).toBeLessThan(1_000_000);
    expect(chunkCards(big.slice(0, 10))).toHaveLength(1);
  });

  it('checks decks before they become visible', () => {
    const cards = [{ question: 'What is ATP?', answer: 'Energy', explanation: '', hint: '' }];
    expect(checkPublishable({ title: 'Cell biology basics', description: 'Intro', tags: [], cards }, 'public').errors).toEqual([]);
    expect(checkPublishable({ title: 'Bio', description: '', tags: [], cards: [] }, 'unlisted').errors.length).toBeGreaterThan(0);
    expect(checkPublishable({ title: 'Swear deck', description: 'fuck', tags: [], cards }, 'public').errors.length).toBe(1);
    // The same deck can still be shared by link.
    expect(checkPublishable({ title: 'Swear deck', description: 'fuck', tags: [], cards }, 'unlisted').errors).toEqual([]);
    expect(checkPublishable({ title: 'Contacts', description: '', tags: [], cards: [{ question: 'Mail?', answer: 'me@example.com', explanation: '', hint: '' }] }, 'unlisted').warnings.join(' ')).toMatch(/email/);
  });
});

describe('saving a personal copy', () => {
  const meta: SharedDeckMeta = { slug: 'cells-abc123', title: 'Cells', description: 'All about cells', authorName: 'Ana', color: 'teal', icon: 'flask', tags: ['bio'], cardCount: 2 };
  const cards: SharedCard[] = [
    { id: 'x1', question: 'Nucleus?', answer: 'Holds DNA', explanation: '', hint: '', tags: [], aliases: [], questionImage: null, answerImage: null },
    { id: 'x2', question: 'Ribosome?', answer: 'Makes protein', explanation: '', hint: '', tags: [], aliases: [], questionImage: null, answerImage: null },
  ];

  beforeEach(async () => {
    await deleteAllData();
  });

  it('creates an independent deck with fresh progress and remembers where it came from', async () => {
    const deckId = await saveSharedCopy(meta, cards);
    const deck = await db.decks.get(deckId);
    expect(deck?.origin).toMatchObject({ slug: 'cells-abc123', authorName: 'Ana' });
    expect(deck?.share ?? null).toBeNull();
    const saved = await db.cards.where('deckId').equals(deckId).sortBy('position');
    expect(saved.map((c) => c.question)).toEqual(['Nucleus?', 'Ribosome?']);
    expect(saved.every((c) => c.srs.reps === 0 && c.id !== 'x1' && c.id !== 'x2')).toBe(true);
    expect((await db.sharedRefs.get('cells-abc123'))?.savedDeckId).toBe(deckId);
    expect(await findSavedCopies('cells-abc123')).toHaveLength(1);
  });

  it('records opened decks for "Shared with me" without losing a saved copy link', async () => {
    const deckId = await saveSharedCopy(meta, cards);
    await recordSharedOpen(meta);
    expect((await db.sharedRefs.get('cells-abc123'))?.savedDeckId).toBe(deckId);
  });
});

describe('untrusted shared data', () => {
  it('coerces hostile card documents into safe cards or drops them', async () => {
    const { sanitiseSharedCard, safeColor, safeIcon, safeImage } = await import('./shared');
    expect(sanitiseSharedCard(null)).toBeNull();
    expect(sanitiseSharedCard('text')).toBeNull();
    expect(sanitiseSharedCard({ question: 42, answer: { evil: true } })).toBeNull();
    const c = sanitiseSharedCard({ id: 'x', question: 'Q', answer: 'A', tags: ['ok', 7, null], aliases: 'nope', questionImage: 'javascript:alert(1)', answerImage: 'https://evil.example/tracker.png', explanation: ['x'] })!;
    expect(c).toMatchObject({ question: 'Q', answer: 'A', tags: ['ok'], aliases: [], questionImage: null, answerImage: null, explanation: '' });
    expect(safeImage('https://firebasestorage.googleapis.com/v0/b/x/o/y?alt=media&token=t')).toMatch(/^https:/);
    expect(safeImage('data:image/webp;base64,AAAA')).toMatch(/^data:image/);
    expect(safeImage('data:text/html;base64,AAAA')).toBeNull();
    expect(safeColor('x')).toBe('orange');
    expect(safeColor('teal')).toBe('teal');
    expect(safeIcon('<svg>')).toBe('book');
  });
});
