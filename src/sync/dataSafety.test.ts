import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { FoundyDB, db as activeDb, switchWorkspace } from '@/db/database';
import { restoreTrash } from '@/db/trash';
import { applySrsReview, createCard, createDeck, deleteCards, deleteDeck } from '@/db/repo';
import { newSrsState, schedule } from '@/lib/srs/fsrs';
import type { Deck, Flashcard } from '@/types';
import { SyncEngine } from './engine';
import { MemoryRemote } from './memoryRemote';
import { pendingChanges } from './pending';
import { resetClock, runSystemTx } from './tracking';
import { describeSync } from '@/components/account/SyncIndicator';
import { COLLECTIONS, type CollectionName, type PushResult, type RemoteRecord, type RemoteStore } from './types';

let n = 0;
const open: FoundyDB[] = [];
const engines: SyncEngine[] = [];

function engineFor(db: FoundyDB, remote: RemoteStore, online?: () => boolean) {
  const engine = new SyncEngine({ db, remote, realtime: false, isOnline: online });
  engines.push(engine);
  return engine;
}

async function device(remote: RemoteStore, online?: () => boolean) {
  const db = new FoundyDB(`safety-${++n}-${Math.random()}`, { sync: true });
  await db.open();
  open.push(db);
  return { db, engine: engineFor(db, remote, online) };
}

afterEach(async () => {
  engines.splice(0).forEach((e) => e.stop());
  for (const db of open.splice(0)) {
    db.close();
    await db.delete();
  }
});

const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));

function deck(id: string): Deck {
  return { id, name: 'Deck', description: '', color: 'teal', icon: 'flask', folderId: null, tags: [], archived: 0, createdAt: 1, updatedAt: 1, lastStudiedAt: null, lastOpenedAt: null };
}

function card(id: string, patch: Partial<Flashcard> = {}): Flashcard {
  const srs = newSrsState(1);
  return { id, deckId: 'd1', question: 'q', answer: 'a', explanation: '', hint: '', tags: [], aliases: [], questionImage: null, answerImage: null, position: 0, flagged: 0, srs, due: srs.due, createdAt: 1, updatedAt: 1, ...patch };
}

/** Cloud without a Storage bucket: images over the inline limit are uploaded as null. */
class NoStorageRemote extends MemoryRemote {
  keepsLocalOnly = (value: unknown) => typeof value === 'string' && value.startsWith('data:') && value.length > 20;
  async push(collection: CollectionName, records: RemoteRecord[]): Promise<PushResult> {
    return super.push(
      collection,
      records.map((r) =>
        collection === 'cards' && r.data
          ? { ...r, data: { ...r.data, questionImage: this.keepsLocalOnly(r.data.questionImage) ? null : r.data.questionImage, answerImage: this.keepsLocalOnly(r.data.answerImage) ? null : r.data.answerImage } }
          : r,
      ),
    );
  }
}

const BIG = `data:image/webp;base64,${'A'.repeat(64)}`;

describe('images that cannot be uploaded', () => {
  it('survive an edit made on a device that never received them', async () => {
    const remote = new NoStorageRemote();
    const a = await device(remote);
    await a.db.decks.add(deck('d1'));
    await a.db.cards.add(card('c1', { questionImage: BIG, answerImage: BIG }));
    await a.engine.syncNow();
    const b = await device(remote);
    await b.engine.syncNow();
    expect((await b.db.cards.get('c1'))!.questionImage).toBeNull();

    await tick(5);
    await b.db.cards.update('c1', { question: 'edited on B' });
    await b.engine.syncNow();
    await a.engine.syncNow();

    const got = (await a.db.cards.get('c1'))!;
    expect(got.question).toBe('edited on B');
    expect(got.questionImage).toBe(BIG);
    expect(got.answerImage).toBe(BIG);
  });

  it('still take a replacement image, and uploadable images can be removed', async () => {
    const remote = new NoStorageRemote();
    const a = await device(remote);
    await a.db.decks.add(deck('d1'));
    await a.db.cards.add(card('c1', { questionImage: BIG, answerImage: 'data:,x' }));
    await a.engine.syncNow();
    const b = await device(remote);
    await b.engine.syncNow();
    await tick(5);
    await b.db.cards.update('c1', { questionImage: 'data:,new', answerImage: null });
    await b.engine.syncNow();
    await a.engine.syncNow();
    expect(await a.db.cards.get('c1')).toMatchObject({ questionImage: 'data:,new', answerImage: null });
  });
});

describe('deletes and clocks', () => {
  it('a review on another device does not cancel a pending card delete', async () => {
    const remote = new MemoryRemote();
    const a = await device(remote);
    await a.db.decks.add(deck('d1'));
    await a.db.cards.add(card('c1'));
    await a.engine.syncNow();
    const b = await device(remote);
    await b.engine.syncNow();

    await a.db.cards.delete('c1');
    await tick(5);
    const srs = schedule((await b.db.cards.get('c1'))!.srs, 3, Date.now(), 0.9);
    await b.db.cards.update('c1', { srs, due: srs.due });
    await b.engine.syncNow();
    await a.engine.syncNow();
    await b.engine.syncNow();

    expect(remote.get('cards', 'c1')!.deleted).toBe(true);
    expect(await a.db.cards.get('c1')).toBeUndefined();
    expect(await b.db.cards.get('c1')).toBeUndefined();
  });

  it('a later local edit or review outranks a time written by a fast clock', async () => {
    const remote = new MemoryRemote();
    const a = await device(remote);
    const future = Date.now() + 3_600_000;
    // As after a reload: the record carries a time this session has not observed.
    await runSystemTx(a.db, ['decks', 'cards'], async () => {
      await a.db.decks.add(deck('d1'));
      await a.db.cards.add(card('c1', { _lm: future, _lmP: future } as Partial<Flashcard>));
    });
    await a.db.cards.update('c1', { question: 'later edit', flagged: 1 });
    const got = (await a.db.cards.get('c1')) as Flashcard & { _lm: number; _lmP: number };
    expect(got._lm).toBeGreaterThan(future);
    expect(got._lmP).toBeGreaterThan(future);
  });
});

describe('unsynced work is countable without the engine', () => {
  it('counts dirty records, tombstones and images that stay on this device', async () => {
    const remote = new MemoryRemote();
    const a = await device(remote);
    await a.db.decks.add(deck('d1'));
    await a.db.cards.add(card('c1', { questionImage: BIG }));
    expect(await pendingChanges(a.db, 20)).toEqual({ changes: 2, localImages: 1 });
    await a.engine.syncNow();
    expect(await pendingChanges(a.db, 20)).toEqual({ changes: 0, localImages: 1 });
    expect(await pendingChanges(a.db, null)).toEqual({ changes: 0, localImages: 0 });
    await a.db.cards.delete('c1');
    await tick();
    expect((await pendingChanges(a.db, null)).changes).toBe(1);
  });
});

describe('fields this version does not know about', () => {
  it('survive a round trip through another device', async () => {
    const remote = new MemoryRemote();
    const a = await device(remote);
    await a.db.decks.add({ ...deck('d1'), newDeckField: { x: 1 } } as Deck);
    await a.db.cards.add({ ...card('c1'), newCardField: 'keep' } as Flashcard);
    await a.db.preferences.put({ id: 'preferences', newPref: true } as never);
    await a.engine.syncNow();
    const b = await device(remote);
    await b.engine.syncNow();
    await tick(5);
    await b.db.decks.update('d1', { name: 'renamed' });
    await b.db.cards.update('c1', { question: 'edited' });
    await b.db.preferences.update('preferences', { theme: 'dark' });
    await b.engine.syncNow();
    await a.engine.syncNow();
    expect(await a.db.decks.get('d1')).toMatchObject({ name: 'renamed', newDeckField: { x: 1 } });
    expect(await a.db.cards.get('c1')).toMatchObject({ question: 'edited', newCardField: 'keep' });
    expect(await a.db.preferences.get('preferences')).toMatchObject({ theme: 'dark', newPref: true });
  });
});

describe('offline, then reconnect', () => {
  it('keeps the edit queued while offline and uploads it on reconnect', async () => {
    const remote = new MemoryRemote();
    let online = true;
    const a = await device(remote, () => online);
    await a.db.decks.add(deck('d1'));
    await a.db.cards.add(card('c1'));
    await a.engine.syncNow();
    online = false;
    await a.db.cards.update('c1', { question: 'offline edit' });
    await a.engine.syncNow();
    expect(a.engine.status.phase).toBe('offline');
    expect(await a.engine.pendingCount()).toBe(1);
    online = true;
    await a.engine.syncNow();
    expect(a.engine.status.phase).toBe('synced');
    expect(remote.get('cards', 'c1')!.data!.question).toBe('offline edit');
  });
});

describe('restore from Recently deleted, across devices', () => {
  /** A signed-in workspace on the global `db` (what restoreTrash uses) plus a second device. */
  async function setup() {
    const remote = new MemoryRemote();
    await switchWorkspace(`restore-${++n}-${Math.random()}`);
    const a = { db: activeDb, engine: engineFor(activeDb, remote) };
    const d = await createDeck({ name: 'D' });
    const c = await createCard(d.id, { question: 'q', answer: 'a' });
    await applySrsReview(c, 3, { sessionId: null, durationMs: 100, retention: 0.9 });
    await a.engine.syncNow();
    const b = await device(remote);
    await b.engine.syncNow();
    const studied = (await a.db.cards.get(c.id))!;
    return { remote, a, b, d, c: studied };
  }

  async function expectRestored(t: Awaited<ReturnType<typeof setup>>) {
    for (const dev of [t.a, t.b, await device(t.remote)]) {
      await dev.engine.syncNow();
      const got = await dev.db.cards.get(t.c.id);
      expect(got).toMatchObject({ deckId: t.d.id, question: 'q', srs: t.c.srs, due: t.c.due });
      expect(await dev.db.decks.get(t.d.id)).toBeTruthy();
      expect(await dev.db.reviews.count()).toBe(1);
    }
    await switchWorkspace(null);
  }

  it('before the deletion has uploaded', async () => {
    const t = await setup();
    const trashId = (await deleteDeck(t.d.id))!;
    await tick();
    await restoreTrash(trashId);
    await t.a.engine.syncNow();
    await expectRestored(t);
  });

  it('after the deletion reached the cloud and the other device', async () => {
    const t = await setup();
    const trashId = (await deleteDeck(t.d.id))!;
    await tick();
    await t.a.engine.syncNow();
    await t.b.engine.syncNow();
    expect(await t.b.db.cards.count()).toBe(0);
    await restoreTrash(trashId);
    await t.a.engine.syncNow();
    await expectRestored(t);
  });

  it('after a reload, even if the deletion carried a fast clock time', async () => {
    const remote = new MemoryRemote();
    await switchWorkspace(`restore-clock-${++n}-${Math.random()}`);
    const d = await createDeck({ name: 'D' });
    const c = await createCard(d.id, { question: 'q', answer: 'a' });
    const first = engineFor(activeDb, remote);
    await first.syncNow();
    // A device with a fast clock wrote the newest version of this card.
    const future = Date.now() + 3_600_000;
    const stored = remote.get('cards', c.id)!;
    await remote.push('cards', [{ ...stored, lm: future }]);
    await first.syncNow();
    const trashId = (await deleteCards([c.id]))!;
    await tick();
    await first.syncNow();
    first.stop();
    // Later than the pull overlap: the next session never downloads the deletion again.
    for (const c of COLLECTIONS) await activeDb.syncState.put({ key: `cursor:${c}`, value: Number.MAX_SAFE_INTEGER });

    resetClock();
    const second = engineFor(activeDb, remote);
    await second.start();
    await second.syncNow();
    await restoreTrash(trashId);
    await second.syncNow();
    expect(await activeDb.cards.get(c.id)).toMatchObject({ question: 'q' });
    expect(remote.get('cards', c.id)!.deleted).toBe(false);
    await switchWorkspace(null);
  });

  it('single cards, after the deletion uploaded', async () => {
    const t = await setup();
    const trashId = (await deleteCards([t.c.id]))!;
    await tick();
    await t.a.engine.syncNow();
    await t.b.engine.syncNow();
    await restoreTrash(trashId);
    await t.a.engine.syncNow();
    await expectRestored(t);
  });
});

describe('sync status wording', () => {
  const status = { phase: 'offline' as const, pending: 0, lastSyncedAt: null, error: null, initialLoad: false };
  it('does not claim everything is saved while the library is still downloading', () => {
    expect(describeSync({ ...status, initialLoad: true }, false).detail).toMatch(/not finished downloading/);
  });
  it('counts changes waiting offline', () => {
    expect(describeSync({ ...status, pending: 2 }, false).detail).toContain('2 changes');
  });
  it('shows the error', () => {
    expect(describeSync({ ...status, phase: 'error', error: 'Nope' }, true)).toMatchObject({ label: 'Sync problem', detail: 'Nope' });
  });
});
