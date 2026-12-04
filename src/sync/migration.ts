import type { FoundyDB } from '@/db/database';
import { uid as newId } from '@/lib/utils';
import type { Deck, Flashcard, Folder } from '@/types';
import { stripSyncFields } from './tracking';

/**
 * Bringing a device's signed-out ("guest") library into a Google account.
 *
 *  - The guest library is only read, never changed or deleted.
 *  - Nothing in the account is deleted or overwritten, except that a
 *    duplicate card adopts the guest card's study progress when the guest
 *    copy was reviewed more recently.
 *  - Running it twice is harmless: records already imported (same id) are skipped.
 *  - Everything is written in one IndexedDB transaction: it fully succeeds
 *    or changes nothing. The sync engine then uploads the result.
 */

export type MigrationMode = 'merge' | 'copy';

export type DeckPlanKind = 'new' | 'already-imported' | 'merge';

export interface DeckPlan {
  guestDeckId: string;
  name: string;
  cards: number;
  kind: DeckPlanKind;
  /** Account deck the cards go into (for already-imported / merge). */
  targetDeckId: string | null;
  targetDeckName: string | null;
  duplicateCards: number;
}

export interface MigrationPreview {
  decks: DeckPlan[];
  totals: {
    decks: number;
    newDecks: number;
    mergedDecks: number;
    cards: number;
    newCards: number;
    duplicateCards: number;
    reviews: number;
    sessions: number;
    folders: number;
  };
}

export interface MigrationSummary {
  decksCreated: number;
  decksMerged: number;
  cardsAdded: number;
  cardsSkipped: number;
  progressUpdated: number;
  reviews: number;
  sessions: number;
  folders: number;
}

/**
 * How two cards are compared for "is this the same card?".
 * Case, extra spaces, punctuation and Markdown emphasis are ignored, so
 * "What is ATP?" and "what is  ATP" match, while different wording does not.
 */
export function normaliseForMatch(text: string): string {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[*_`~]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

export function cardKey(c: Pick<Flashcard, 'question' | 'answer'>): string {
  return `${normaliseForMatch(c.question)}\u0000${normaliseForMatch(c.answer)}`;
}

const deckNameKey = (name: string) => normaliseForMatch(name);

export async function hasGuestData(guest: FoundyDB): Promise<boolean> {
  return (await guest.decks.count()) > 0;
}

interface Plan {
  preview: MigrationPreview;
  guestDecks: Deck[];
  guestCardsByDeck: Map<string, Flashcard[]>;
  /** guest card id → existing account card id, for duplicates. */
  duplicateOf: Map<string, string>;
}

async function plan(guest: FoundyDB, target: FoundyDB, mode: MigrationMode): Promise<Plan> {
  const [guestDecks, guestCards, targetDecks, targetCards, reviews, sessions, folders] = await Promise.all([
    guest.decks.toArray(),
    guest.cards.toArray(),
    target.decks.toArray(),
    target.cards.toArray(),
    guest.reviews.count(),
    guest.sessions.count(),
    guest.folders.count(),
  ]);
  const targetById = new Map(targetDecks.map((d) => [d.id, d]));
  const targetByName = new Map<string, Deck>();
  for (const d of [...targetDecks].sort((a, b) => a.archived - b.archived)) {
    const k = deckNameKey(d.name);
    if (!targetByName.has(k)) targetByName.set(k, d);
  }
  const targetCardsByDeck = new Map<string, Flashcard[]>();
  for (const c of targetCards) {
    const list = targetCardsByDeck.get(c.deckId);
    if (list) list.push(c);
    else targetCardsByDeck.set(c.deckId, [c]);
  }
  const targetCardIds = new Set(targetCards.map((c) => c.id));
  const guestCardsByDeck = new Map<string, Flashcard[]>();
  for (const c of guestCards) {
    const list = guestCardsByDeck.get(c.deckId);
    if (list) list.push(c);
    else guestCardsByDeck.set(c.deckId, [c]);
  }

  const duplicateOf = new Map<string, string>();
  const decks: DeckPlan[] = guestDecks.map((gd) => {
    const cards = guestCardsByDeck.get(gd.id) ?? [];
    let kind: DeckPlanKind = 'new';
    let target: Deck | undefined;
    if (targetById.has(gd.id)) {
      kind = 'already-imported';
      target = targetById.get(gd.id);
    } else if (mode === 'merge' && targetByName.has(deckNameKey(gd.name))) {
      kind = 'merge';
      target = targetByName.get(deckNameKey(gd.name));
    }
    let duplicates = 0;
    if (target) {
      const existing = targetCardsByDeck.get(target.id) ?? [];
      const byKey = new Map(existing.map((c) => [cardKey(c), c.id]));
      for (const c of cards) {
        const match = targetCardIds.has(c.id) ? c.id : byKey.get(cardKey(c));
        if (match) {
          duplicateOf.set(c.id, match);
          duplicates++;
        }
      }
    } else {
      // A card id can exist in the account even if its deck was renamed or moved.
      for (const c of cards) if (targetCardIds.has(c.id)) {
        duplicateOf.set(c.id, c.id);
        duplicates++;
      }
    }
    return { guestDeckId: gd.id, name: gd.name, cards: cards.length, kind, targetDeckId: target?.id ?? null, targetDeckName: target?.name ?? null, duplicateCards: duplicates };
  });

  const totalCards = decks.reduce((n, d) => n + d.cards, 0);
  const duplicateCards = decks.reduce((n, d) => n + d.duplicateCards, 0);
  return {
    preview: {
      decks,
      totals: {
        decks: decks.length,
        newDecks: decks.filter((d) => d.kind === 'new').length,
        mergedDecks: decks.filter((d) => d.kind !== 'new').length,
        cards: totalCards,
        newCards: totalCards - duplicateCards,
        duplicateCards,
        reviews,
        sessions,
        folders,
      },
    },
    guestDecks,
    guestCardsByDeck,
    duplicateOf,
  };
}

export async function previewMigration(guest: FoundyDB, target: FoundyDB, mode: MigrationMode = 'merge'): Promise<MigrationPreview> {
  return (await plan(guest, target, mode)).preview;
}

export async function runMigration(guest: FoundyDB, target: FoundyDB, mode: MigrationMode = 'merge'): Promise<MigrationSummary> {
  const p = await plan(guest, target, mode);
  const [guestFolders, guestReviews, guestSessions, guestImports, guestPrefs] = await Promise.all([
    guest.folders.toArray(),
    guest.reviews.toArray(),
    guest.sessions.toArray(),
    guest.imports.toArray(),
    guest.preferences.get('preferences'),
  ]);
  const summary: MigrationSummary = { decksCreated: 0, decksMerged: 0, cardsAdded: 0, cardsSkipped: 0, progressUpdated: 0, reviews: 0, sessions: 0, folders: 0 };

  await target.transaction('rw', [target.decks, target.cards, target.folders, target.reviews, target.sessions, target.imports, target.preferences, target.syncState], async () => {
    // Folders: reuse by id or by name.
    const folderMap = new Map<string, string>();
    const targetFolders = await target.folders.toArray();
    for (const f of guestFolders) {
      const same = targetFolders.find((t) => t.id === f.id) ?? targetFolders.find((t) => deckNameKey(t.name) === deckNameKey(f.name));
      if (same) folderMap.set(f.id, same.id);
      else {
        const folder: Folder = { ...stripSyncFields(f) };
        await target.folders.add(folder);
        folderMap.set(f.id, folder.id);
        summary.folders++;
      }
    }

    const deckMap = new Map<string, string>();
    const cardMap = new Map<string, string>();
    for (const dp of p.preview.decks) {
      const gd = p.guestDecks.find((d) => d.id === dp.guestDeckId)!;
      let deckId: string;
      if (dp.kind === 'new') {
        deckId = (await target.decks.get(gd.id)) ? newId() : gd.id;
        await target.decks.add({ ...stripSyncFields(gd), id: deckId, share: null, folderId: gd.folderId ? folderMap.get(gd.folderId) ?? null : null });
        summary.decksCreated++;
      } else {
        deckId = dp.targetDeckId!;
        summary.decksMerged++;
      }
      deckMap.set(gd.id, deckId);

      const existing = await target.cards.where('[deckId+position]').between([deckId, -Infinity], [deckId, Infinity]).last();
      let pos = existing ? existing.position + 1 : 0;
      const cards = [...(p.guestCardsByDeck.get(gd.id) ?? [])].sort((a, b) => a.position - b.position);
      for (const c of cards) {
        const dup = p.duplicateOf.get(c.id);
        if (dup) {
          cardMap.set(c.id, dup);
          summary.cardsSkipped++;
          // Keep whichever copy was studied more recently.
          const t = await target.cards.get(dup);
          if (t && (c.srs.lastReview ?? 0) > (t.srs.lastReview ?? 0)) {
            await target.cards.update(dup, { srs: c.srs, due: c.due, flagged: c.flagged });
            summary.progressUpdated++;
          }
          continue;
        }
        const id = (await target.cards.get(c.id)) ? newId() : c.id;
        await target.cards.add({ ...stripSyncFields(c), id, deckId, position: dp.kind === 'new' ? c.position : pos++ });
        cardMap.set(c.id, id);
        summary.cardsAdded++;
      }
    }

    // Study history: copy every log not already present, pointing at the account's cards.
    for (const r of guestReviews) {
      const cardId = cardMap.get(r.cardId);
      const deckId = deckMap.get(r.deckId);
      if (!cardId || !deckId || (await target.reviews.get(r.id))) continue;
      await target.reviews.add({ ...stripSyncFields(r), cardId, deckId });
      summary.reviews++;
    }
    for (const s of guestSessions) {
      if (await target.sessions.get(s.id)) continue;
      const deckIds = s.deckIds.map((d) => deckMap.get(d)).filter((d): d is string => !!d);
      if (!deckIds.length) continue;
      await target.sessions.add({ ...stripSyncFields(s), deckIds, missedCardIds: s.missedCardIds.map((c) => cardMap.get(c)).filter((c): c is string => !!c) });
      summary.sessions++;
    }
    for (const imp of guestImports) {
      const deckId = deckMap.get(imp.deckId);
      if (deckId && !(await target.imports.get(imp.id))) await target.imports.add({ ...stripSyncFields(imp), deckId });
    }
    if (guestPrefs && !(await target.preferences.get('preferences'))) await target.preferences.add(stripSyncFields(guestPrefs));

    await target.syncState.put({ key: 'guestMigration', value: { at: Date.now(), mode, summary } });
  });
  return summary;
}

/** Remember the learner's choice so the prompt is not shown again on this device. */
export async function setMigrationDecision(target: FoundyDB, decision: 'imported' | 'dismissed'): Promise<void> {
  await target.syncState.put({ key: 'guestMigrationDecision', value: decision });
}

export async function getMigrationDecision(target: FoundyDB): Promise<'imported' | 'dismissed' | null> {
  return ((await target.syncState.get('guestMigrationDecision'))?.value as 'imported' | 'dismissed' | undefined) ?? null;
}
