import type { FoundyDB } from '@/db/database';
import { SYNCED_TABLES } from './types';

export interface PendingChanges {
  /** Edits and deletions the cloud has not confirmed. */
  changes: number;
  /** Cards with an image that exists only on this device (it cannot be uploaded). */
  localImages: number;
}

/**
 * Read straight from the database, so it is right even when the sync engine
 * never started. `inlineLimit` is null when images are stored in the cloud.
 */
export async function pendingChanges(db: FoundyDB, inlineLimit: number | null): Promise<PendingChanges> {
  let changes = await db.tombstones.count();
  for (const t of SYNCED_TABLES) changes += await db.table(t).where('_dirty').above(0).count();
  const tooBig = (v: unknown) => typeof v === 'string' && v.startsWith('data:') && v.length > inlineLimit!;
  const localImages = inlineLimit === null ? 0 : await db.cards.filter((c) => tooBig(c.questionImage) || tooBig(c.answerImage)).count();
  return { changes, localImages };
}
