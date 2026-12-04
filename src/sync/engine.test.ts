import { afterEach, describe, expect, it } from 'vitest';
import { FoundyDB } from '@/db/database';
import { newSrsState, schedule } from '@/lib/srs/fsrs';
import type { Deck, Flashcard } from '@/types';
import { SyncEngine } from './engine';
import { MemoryRemote } from './memoryRemote';
import type { CollectionName, PullResult, PushResult, RemoteRecord, RemoteStore } from './types';

let n = 0;
const open: FoundyDB[] = [];
const engines: SyncEngine[] = [];

async function device(remote: RemoteStore, opts: { realtime?: boolean; online?: () => boolean } = {}) {
  const db = new FoundyDB(`device-${++n}-${Math.random()}`, { sync: true });
  await db.open();
  open.push(db);
  const engine = new SyncEngine({ db, remote, realtime: opts.realtime ?? false, isOnline: opts.online });
  engines.push(engine);
  return { db, engine };
}

afterEach(async () => {
  engines.splice(0).forEach((e) => e.stop());
  for (const db of open.splice(0)) {
    db.close();
    await db.delete();
  }
});

const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));

function deck(id: string, name = 'Biology'): Deck {
  return { id, name, description: '', color: 'teal', icon: 'flask', folderId: null, tags: [], archived: 0, createdAt: 1, updatedAt: 1, lastStudiedAt: null, lastOpenedAt: null };
}

function card(id: string, deckId: string, question: string, answer = 'a'): Flashcard {
  const srs = newSrsState(1);
  return { id, deckId, question, answer, explanation: '', hint: '', tags: [], aliases: [], questionImage: null, answerImage: null, position: 0, flagged: 0, srs, due: srs.due, createdAt: 1, updatedAt: 1 };
}

describe('sync engine: basics', () => {
  it('uploads a new deck, its cards and their progress, then clears the queue', async () => {
    const remote = new MemoryRemote();
    const a = await device(remote);
    await a.db.decks.add(deck('d1'));
    await a.db.cards.bulkAdd([card('c1', 'd1', 'Mitochondria?'), card('c2', 'd1', 'Ribosome?')]);
    expect(await a.engine.pendingCount()).toBe(3);

    await a.engine.syncNow();
    expect(remote.count('decks')).toBe(1);
    expect(remote.count('cards')).toBe(2);
    expect(remote.count('progress')).toBe(2);
    expect(await a.engine.pendingCount()).toBe(0);
    expect(a.engine.status.phase).toBe('synced');
    // Progress is not stored inside the card content document.
    expect(remote.get('cards', 'c1')!.data!.srs).toBeUndefined();
  });

  it('downloads everything, including study progress, on a second device', async () => {
    const remote = new MemoryRemote();
    const a = await device(remote);
    await a.db.decks.add(deck('d1'));
    const reviewed = card('c1', 'd1', 'Mitochondria?');
    reviewed.srs = schedule(reviewed.srs, 3, Date.now(), 0.9);
    reviewed.due = reviewed.srs.due;
    await a.db.cards.add(reviewed);
    await a.engine.syncNow();

    const b = await device(remote);
    await b.engine.syncNow();
    const got = await b.db.cards.get('c1');
    expect(got?.question).toBe('Mitochondria?');
    expect(got?.srs.reps).toBe(1);
    expect(got?.due).toBe(reviewed.due);
    expect(await b.engine.pendingCount()).toBe(0);
  });

  it('is idempotent: syncing again writes nothing and never duplicates cards', async () => {
    const remote = new MemoryRemote();
    const a = await device(remote);
    await a.db.decks.add(deck('d1'));
    await a.db.cards.add(card('c1', 'd1', 'q'));
    await a.engine.syncNow();
    const writes = remote.writes;
    await a.engine.syncNow();
    await a.engine.syncNow();
    expect(remote.writes).toBe(writes);

    const b = await device(remote);
    await b.engine.syncNow();
    await b.engine.syncNow();
    expect(await b.db.cards.count()).toBe(1);
    expect(remote.writes).toBe(writes);
  });

  it('does not upload when only the deck "last opened" time changes', async () => {
    const remote = new MemoryRemote();
    const a = await device(remote);
    await a.db.decks.add(deck('d1'));
    await a.engine.syncNow();
    await a.db.decks.update('d1', { lastOpenedAt: Date.now() });
    expect(await a.engine.pendingCount()).toBe(0);
  });

  it('syncs preferences', async () => {
    const remote = new MemoryRemote();
    const a = await device(remote);
    const b = await device(remote);
    await a.db.preferences.put({ id: 'preferences', theme: 'dark', dailyTarget: 55 } as never);
    await a.engine.syncNow();
    await b.engine.syncNow();
    const prefs = await b.db.preferences.get('preferences');
    expect(prefs?.theme).toBe('dark');
    expect(prefs?.dailyTarget).toBe(55);
    expect(prefs?.accent).toBe('foundy'); // defaults filled in
  });
});

describe('sync engine: conflicts', () => {
  it('merges a text edit on one device with a review on another', async () => {
    const remote = new MemoryRemote();
    const a = await device(remote);
    await a.db.decks.add(deck('d1'));
    await a.db.cards.add(card('c1', 'd1', 'Old question'));
    await a.engine.syncNow();
    const b = await device(remote);
    await b.engine.syncNow();

    // Both offline: A edits the text, B studies the card.
    await a.db.cards.update('c1', { question: 'New question' });
    const bCard = (await b.db.cards.get('c1'))!;
    const srs = schedule(bCard.srs, 3, Date.now(), 0.9);
    await b.db.cards.update('c1', { srs, due: srs.due });

    await a.engine.syncNow();
    await b.engine.syncNow();
    await a.engine.syncNow();

    for (const db of [a.db, b.db]) {
      const c = (await db.cards.get('c1'))!;
      expect(c.question).toBe('New question');
      expect(c.srs.reps).toBe(1);
    }
    expect(await a.db.conflicts.count()).toBe(0);
    expect(await b.db.conflicts.count()).toBe(0);
  });

  it('newest edit wins and the losing local edit is kept as a recoverable conflict', async () => {
    const remote = new MemoryRemote();
    const a = await device(remote);
    await a.db.decks.add(deck('d1'));
    await a.db.cards.add(card('c1', 'd1', 'v0'));
    await a.engine.syncNow();
    const b = await device(remote);
    await b.engine.syncNow();

    await a.db.cards.update('c1', { question: 'from A (older)' });
    await tick(5);
    await b.db.cards.update('c1', { question: 'from B (newer)' });
    await b.engine.syncNow();
    await a.engine.syncNow();

    expect((await a.db.cards.get('c1'))!.question).toBe('from B (newer)');
    const conflicts = await a.db.conflicts.toArray();
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].local.question).toBe('from A (older)');
    expect(remote.get('cards', 'c1')!.data!.question).toBe('from B (newer)');
  });

  it('a newer offline edit overwrites an older cloud version', async () => {
    const remote = new MemoryRemote();
    const a = await device(remote);
    await a.db.decks.add(deck('d1'));
    await a.db.cards.add(card('c1', 'd1', 'v0'));
    await a.engine.syncNow();
    const b = await device(remote);
    await b.engine.syncNow();

    await b.db.cards.update('c1', { question: 'B older' });
    await b.engine.syncNow();
    await tick(5);
    await a.db.cards.update('c1', { question: 'A newer' });
    await a.engine.syncNow();
    await b.engine.syncNow();
    expect((await b.db.cards.get('c1'))!.question).toBe('A newer');
  });

  it('recovers when the cloud rejects a stale upload (missed pull)', async () => {
    const remote = new MemoryRemote();
    const a = await device(remote);
    await a.db.decks.add(deck('d1', 'Local name'));
    await a.engine.syncNow();
    // Someone else writes a newer version, and A's cursor has (wrongly) moved past it.
    const newer = Date.now() + 60_000;
    await remote.push('decks', [{ id: 'd1', lm: newer, deleted: false, data: { ...deck('d1', 'Cloud name') } }]);
    await a.db.syncState.put({ key: 'cursor:decks', value: Number.MAX_SAFE_INTEGER });
    await a.db.decks.update('d1', { name: 'Stale local edit' });
    await a.engine.syncNow();
    expect((await a.db.decks.get('d1'))!.name).toBe('Cloud name');
    expect(await a.db.conflicts.count()).toBe(1);
    expect(await a.engine.pendingCount()).toBe(0);
  });

  it('keeps an edit made while an upload was in flight', async () => {
    const inner = new MemoryRemote();
    let a: Awaited<ReturnType<typeof device>>;
    let edited = false;
    const remote: RemoteStore = {
      pull: (c, cur) => inner.pull(c, cur),
      fetch: (c, ids) => inner.fetch(c, ids),
      async push(c: CollectionName, records: RemoteRecord[]): Promise<PushResult> {
        const res = await inner.push(c, records);
        if (c === 'cards' && !edited) {
          edited = true;
          await a.db.cards.update('c1', { question: 'edited during upload' });
        }
        return res;
      },
    };
    a = await device(remote);
    await a.db.decks.add(deck('d1'));
    await a.db.cards.add(card('c1', 'd1', 'first'));
    await a.engine.syncNow();
    expect(((await a.db.cards.get('c1'))!._dirty ?? 0) & 1).toBe(1);
    await a.engine.syncNow();
    expect(inner.get('cards', 'c1')!.data!.question).toBe('edited during upload');
  });
});

describe('sync engine: deletions', () => {
  it('propagates deletes and does not resurrect them', async () => {
    const remote = new MemoryRemote();
    const a = await device(remote);
    await a.db.decks.add(deck('d1'));
    await a.db.cards.bulkAdd([card('c1', 'd1', 'q1'), card('c2', 'd1', 'q2')]);
    await a.engine.syncNow();
    const b = await device(remote);
    await b.engine.syncNow();
    expect(await b.db.cards.count()).toBe(2);

    await a.db.cards.delete('c1');
    await tick();
    await a.engine.syncNow();
    expect(remote.get('cards', 'c1')!.deleted).toBe(true);
    expect(remote.get('progress', 'c1')!.deleted).toBe(true);

    await b.engine.syncNow();
    expect(await b.db.cards.get('c1')).toBeUndefined();
    await b.engine.syncNow();
    await a.engine.syncNow();
    expect(await a.db.cards.get('c1')).toBeUndefined();
    expect(await b.db.cards.count()).toBe(1);
    expect(await b.db.tombstones.count()).toBe(0);
  });

  it('an edit made after a delete brings the record back; one made before is saved as a conflict', async () => {
    const remote = new MemoryRemote();
    const a = await device(remote);
    await a.db.decks.add(deck('d1'));
    await a.db.cards.bulkAdd([card('early', 'd1', 'e'), card('late', 'd1', 'l')]);
    await a.engine.syncNow();
    const b = await device(remote);
    await b.engine.syncNow();

    await b.db.cards.update('early', { question: 'edited before delete' });
    await tick(5);
    await a.db.cards.bulkDelete(['early', 'late']);
    await tick(5);
    await b.db.cards.update('late', { question: 'edited after delete' });
    await tick();
    await a.engine.syncNow();
    await b.engine.syncNow();
    await a.engine.syncNow();

    expect(await b.db.cards.get('early')).toBeUndefined();
    expect((await b.db.conflicts.toArray()).map((c) => c.recordId)).toContain('early');
    expect((await a.db.cards.get('late'))?.question).toBe('edited after delete');
  });

  it('does not upload a stale tombstone for a record that was re-created locally', async () => {
    const remote = new MemoryRemote();
    const a = await device(remote);
    await a.db.decks.add(deck('d1'));
    await a.engine.syncNow();
    await a.db.decks.delete('d1');
    await tick();
    await a.db.decks.add(deck('d1', 'Restored'));
    await a.engine.syncNow();
    expect(remote.get('decks', 'd1')!.deleted).toBe(false);
    expect(remote.get('decks', 'd1')!.data!.name).toBe('Restored');
  });
});

describe('sync engine: offline and failures', () => {
  it('queues changes while offline and uploads them when back online', async () => {
    const remote = new MemoryRemote();
    let online = false;
    const a = await device(remote, { online: () => online });
    await a.db.decks.add(deck('d1'));
    await a.engine.syncNow();
    expect(a.engine.status.phase).toBe('offline');
    expect(remote.count('decks')).toBe(0);
    online = true;
    await a.engine.syncNow();
    expect(remote.count('decks')).toBe(1);
  });

  it('keeps the queue across a restart (database reopen)', async () => {
    const remote = new MemoryRemote();
    const name = `restart-${Math.random()}`;
    const first = new FoundyDB(name, { sync: true });
    await first.decks.add(deck('d1'));
    first.close();
    const reopened = new FoundyDB(name, { sync: true });
    open.push(reopened);
    const engine = new SyncEngine({ db: reopened, remote, realtime: false });
    engines.push(engine);
    expect(await engine.pendingCount()).toBe(1);
    await engine.syncNow();
    expect(remote.count('decks')).toBe(1);
  });

  it('reports errors, keeps local changes, and succeeds on retry', async () => {
    const remote = new MemoryRemote();
    const a = await device(remote);
    await a.db.decks.add(deck('d1'));
    remote.failing = Object.assign(new Error('network down'), { code: 'unavailable' });
    await expect(a.engine.syncNow()).rejects.toThrow();
    expect(a.engine.status.phase).toBe('error');
    expect(a.engine.status.error).toMatch(/unreachable/);
    expect(await a.engine.pendingCount()).toBe(1);
    remote.failing = null;
    await a.engine.syncNow();
    expect(remote.count('decks')).toBe(1);
    expect(a.engine.status.error).toBeNull();
  });

  it('applies progress that arrives before its card', async () => {
    const remote = new MemoryRemote();
    const b = await device(remote);
    const srs = schedule(newSrsState(1), 4, Date.now(), 0.9);
    await b.engine.applyRemote('progress', [{ id: 'c1', lm: 50, deleted: false, data: { deckId: 'd1', srs, due: srs.due, flagged: 1 } }]);
    expect(await b.db.pendingRemote.count()).toBe(1);
    await b.engine.applyRemote('cards', [{ id: 'c1', lm: 40, deleted: false, data: { ...card('c1', 'd1', 'q') } }]);
    const c = (await b.db.cards.get('c1'))!;
    expect(c.srs.reps).toBe(1);
    expect(c.flagged).toBe(1);
    expect(await b.db.pendingRemote.count()).toBe(0);
  });
});

describe('sync engine: realtime', () => {
  it('shows another device’s change without a manual sync', async () => {
    const remote = new MemoryRemote();
    const a = await device(remote);
    const b = await device(remote, { realtime: true });
    await b.engine.start(); // first cycle runs, then subscribes
    await tick(20);
    await b.engine.idle();
    await a.db.decks.add(deck('live', 'Live deck'));
    await a.engine.syncNow();
    await tick(50);
    await b.engine.idle();
    expect((await b.db.decks.get('live'))?.name).toBe('Live deck');
  });
});

// Keep the PullResult type referenced for readers of this file.
export type _Pull = PullResult;
