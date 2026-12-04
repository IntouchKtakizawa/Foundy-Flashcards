import { db } from '@/db/database';
import { cardContent } from './merge';
import { stripSyncFields } from './tracking';
import type { ConflictRecord } from './types';

/**
 * Put a losing local edit back. It is written as a normal (tracked) change,
 * so it becomes the newest version and syncs to every device. For cards only
 * the content is restored; study progress keeps its newest value.
 */
export async function restoreConflict(c: ConflictRecord): Promise<void> {
  const table = db.table(c.table);
  const local = stripSyncFields(c.local) as Record<string, unknown>;
  await db.transaction('rw', [table, db.conflicts], async () => {
    const current = await table.get(c.recordId);
    if (!current) {
      await table.put(local);
    } else {
      const patch = c.table === 'cards' ? cardContent(local) : { ...local };
      delete patch.id;
      delete patch.slug;
      await table.update(c.recordId, { ...patch, updatedAt: Date.now() });
    }
    await db.conflicts.delete(c.id);
  });
}

export async function dismissConflict(id: string): Promise<void> {
  await db.conflicts.delete(id);
}
