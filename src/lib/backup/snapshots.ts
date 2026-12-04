import { db as activeDb, type FoundyDB } from '@/db/database';
import { uid } from '@/lib/utils';
import { createBackup, restoreBackup, type FoundyBackup, type RestoreSummary } from './backup';

/**
 * Safety snapshots: a full backup stored on this device, inside the same
 * workspace database (so it is removed together with an account's cache and
 * is never visible to another account). Taken automatically before migration,
 * "replace" restores and "delete all data".
 */

export const MAX_SNAPSHOTS = 3;

export interface SnapshotInfo {
  id: string;
  createdAt: number;
  label: string;
  bytes: number;
}

export async function saveSnapshot(label: string, database: FoundyDB = activeDb): Promise<SnapshotInfo> {
  const backup = await createBackup(database);
  const json = JSON.stringify(backup);
  const rec = { id: uid(), createdAt: Date.now(), label, json, bytes: json.length };
  await database.transaction('rw', database.snapshots, async () => {
    await database.snapshots.add(rec);
    const all = await database.snapshots.orderBy('createdAt').toArray();
    const excess = all.length - MAX_SNAPSHOTS;
    if (excess > 0) await database.snapshots.bulkDelete(all.slice(0, excess).map((s) => s.id));
  });
  return { id: rec.id, createdAt: rec.createdAt, label, bytes: rec.bytes };
}

export async function listSnapshots(database: FoundyDB = activeDb): Promise<SnapshotInfo[]> {
  const all = await database.snapshots.orderBy('createdAt').reverse().toArray();
  return all.map(({ id, createdAt, label, bytes }) => ({ id, createdAt, label, bytes }));
}

export async function getSnapshotBackup(id: string, database: FoundyDB = activeDb): Promise<FoundyBackup | null> {
  const rec = await database.snapshots.get(id);
  return rec ? (JSON.parse(rec.json) as FoundyBackup) : null;
}

/** Restore a snapshot, replacing current data (a new snapshot of the current state is taken first). */
export async function restoreSnapshot(id: string, database: FoundyDB = activeDb): Promise<RestoreSummary> {
  const backup = await getSnapshotBackup(id, database);
  if (!backup) throw new Error('That snapshot no longer exists.');
  await saveSnapshot('Before restoring a snapshot', database);
  return restoreBackup(backup, 'replace', database);
}

export async function deleteSnapshot(id: string, database: FoundyDB = activeDb): Promise<void> {
  await database.snapshots.delete(id);
}
