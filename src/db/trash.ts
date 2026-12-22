/**
 * Recently deleted: deleting a deck or cards keeps a local, restorable copy.
 *
 * Stored in the existing `meta` table (never synced, no schema change). The copy
 * is written in the same transaction as the delete, so there is no window where
 * the data exists nowhere.
 */
import { db } from './database';
import { uid } from '@/lib/utils';
import { stripSyncFields } from '@/sync/tracking';
import type { Deck, Flashcard, ReviewLog } from '@/types';

const PREFIX = 'trash:';
export const TRASH_DAYS = 30;
export const TRASH_LIMIT = 50;

export interface TrashEntry {
  id: string;
  kind: 'deck' | 'cards';
  label: string;
  deletedAt: number;
  decks: Deck[];
  cards: Flashcard[];
  reviews: ReviewLog[];
}

export interface TrashRestoreResult {
  decks: number;
  cards: number;
}

/** Call inside a read-write transaction that includes `db.meta`. */
export async function addToTrash(entry: Omit<TrashEntry, 'id' | 'deletedAt'>): Promise<string> {
  const id = uid();
  const value: TrashEntry = { ...entry, id, deletedAt: Date.now() };
  await db.meta.put({ key: PREFIX + id, value });
  return id;
}

export async function listTrash(): Promise<TrashEntry[]> {
  const rows = await db.meta.where('key').startsWith(PREFIX).toArray();
  return rows.map((r) => r.value as TrashEntry).sort((a, b) => b.deletedAt - a.deletedAt);
}

/** Drop entries past the retention window. Runs when the list is opened. */
export async function pruneTrash(now = Date.now()): Promise<void> {
  const all = await listTrash();
  const expired = all.filter((e, i) => i >= TRASH_LIMIT || now - e.deletedAt > TRASH_DAYS * 86_400_000);
  await db.meta.bulkDelete(expired.map((e) => PREFIX + e.id));
}

export async function discardTrash(id: string): Promise<void> {
  await db.meta.delete(PREFIX + id);
}

/**
 * Put deleted records back under their original IDs. Records that exist again
 * (restored from a backup, or synced from another device) are left untouched.
 */
export async function restoreTrash(id: string): Promise<TrashRestoreResult> {
  const result: TrashRestoreResult = { decks: 0, cards: 0 };
  await db.transaction('rw', [db.decks, db.cards, db.reviews, db.folders, db.meta], async () => {
    const row = await db.meta.get(PREFIX + id);
    if (!row) throw new Error('This item is no longer in Recently deleted.');
    const entry = row.value as TrashEntry;

    for (const deck of entry.decks) {
      if (await db.decks.get(deck.id)) continue;
      const folderId = deck.folderId && (await db.folders.get(deck.folderId)) ? deck.folderId : null;
      await db.decks.add({ ...stripSyncFields(deck), folderId });
      result.decks++;
    }
    let orphaned = 0;
    for (const card of entry.cards) {
      if (!(await db.decks.get(card.deckId))) {
        orphaned++;
        continue;
      }
      if (await db.cards.get(card.id)) continue;
      await db.cards.add(stripSyncFields(card));
      result.cards++;
    }
    for (const review of entry.reviews) {
      if (!(await db.cards.get(review.cardId))) continue;
      if (!(await db.reviews.get(review.id))) await db.reviews.add(stripSyncFields(review));
    }
    // Keep the entry if some cards had nowhere to go: restore their deck first.
    if (orphaned && !result.cards) throw new Error('Restore the deck these cards belonged to first.');
    if (!orphaned) await db.meta.delete(PREFIX + id);
  });
  return result;
}
