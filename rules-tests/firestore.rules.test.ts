import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { collection, deleteDoc, doc, getDoc, getDocs, increment, limit, query, serverTimestamp, setDoc, updateDoc, where, writeBatch } from 'firebase/firestore';

/**
 * Firestore security rules tests. Run with the emulator:
 *   npm run test:rules
 * (requires Java and runs firebase-tools via npx).
 */

let env: RulesTestEnvironment;
const hasEmulator = !!process.env.FIRESTORE_EMULATOR_HOST;

beforeAll(async () => {
  if (!hasEmulator) return;
  env = await initializeTestEnvironment({
    projectId: 'demo-foundy',
    firestore: { rules: readFileSync('firestore.rules', 'utf8') },
  });
});

afterAll(async () => {
  await env?.cleanup();
});

beforeEach(async () => {
  await env?.clearFirestore();
});

const alice = () => env.authenticatedContext('alice').firestore();
const bob = () => env.authenticatedContext('bob').firestore();
const anon = () => env.unauthenticatedContext().firestore();
const admin = () => env.authenticatedContext('mod', { admin: true }).firestore();

function record(lm: number, extra: Record<string, unknown> = {}) {
  return { ...extra, _lm: lm, _deleted: false, serverUpdatedAt: serverTimestamp() };
}

function deckDoc(slug: string, owner: string, over: Record<string, unknown> = {}) {
  return {
    slug,
    ownerUid: owner,
    authorName: 'Alice',
    title: 'Cell biology',
    description: 'Cells',
    subject: 'Biology',
    tags: ['cells'],
    color: 'teal',
    icon: 'flask',
    searchTokens: ['ce', 'cell'],
    cardCount: 1,
    chunkCount: 1,
    visibility: 'public',
    hidden: false,
    featured: false,
    reportCount: 0,
    ...over,
  };
}

async function seedDeck(slug: string, over: Record<string, unknown> = {}) {
  await env.withSecurityRulesDisabled(async (ctx) => {
    const fs = ctx.firestore();
    await setDoc(doc(fs, 'publicDecks', slug), { ...deckDoc(slug, 'alice', over), publishedAt: new Date() });
    await setDoc(doc(fs, 'publicDecks', slug, 'chunks', '0'), { index: 0, cards: [{ id: 'c1', question: 'q', answer: 'a' }] });
  });
}

describe.skipIf(!hasEmulator)('private library', () => {
  it('lets a student read and write only their own records', async () => {
    await assertSucceeds(setDoc(doc(alice(), 'users/alice/cards/c1'), record(10, { question: 'q' })));
    await assertSucceeds(getDoc(doc(alice(), 'users/alice/cards/c1')));
    await assertFails(getDoc(doc(bob(), 'users/alice/cards/c1')));
    await assertFails(setDoc(doc(bob(), 'users/alice/cards/c2'), record(10)));
    await assertFails(getDoc(doc(anon(), 'users/alice/cards/c1')));
  });

  it('keeps FSRS progress private to its owner', async () => {
    await assertSucceeds(setDoc(doc(alice(), 'users/alice/progress/c1'), record(10, { srs: { reps: 3 } })));
    await assertFails(getDoc(doc(bob(), 'users/alice/progress/c1')));
    await assertFails(getDocs(collection(bob(), 'users/alice/progress')));
  });

  it('refuses stale writes (last-writer-wins) but accepts re-sends of the same version', async () => {
    await assertSucceeds(setDoc(doc(alice(), 'users/alice/decks/d1'), record(20, { name: 'new' })));
    await assertFails(setDoc(doc(alice(), 'users/alice/decks/d1'), record(10, { name: 'old' })));
    await assertSucceeds(setDoc(doc(alice(), 'users/alice/decks/d1'), record(20, { name: 'new' })));
    await assertSucceeds(setDoc(doc(alice(), 'users/alice/decks/d1'), record(30, { name: 'newer' })));
  });

  it('requires sync metadata and a known collection', async () => {
    await assertFails(setDoc(doc(alice(), 'users/alice/decks/d1'), { name: 'no metadata' }));
    await assertFails(setDoc(doc(alice(), 'users/alice/secrets/x'), record(1)));
  });

  it('accepts review-day documents only with valid ids and shape', async () => {
    await assertSucceeds(setDoc(doc(alice(), 'users/alice/reviewDays/2026-12-04'), { items: { r1: { _lm: 1 } }, serverUpdatedAt: serverTimestamp() }, { merge: true }));
    await assertFails(setDoc(doc(alice(), 'users/alice/reviewDays/not-a-day'), { items: {}, serverUpdatedAt: serverTimestamp() }));
    await assertFails(setDoc(doc(bob(), 'users/alice/reviewDays/2026-12-04'), { items: {}, serverUpdatedAt: serverTimestamp() }));
  });

  it('protects the profile and limits the public name', async () => {
    await assertSucceeds(setDoc(doc(alice(), 'users/alice'), { publicName: 'Alice', createdAt: serverTimestamp() }));
    await assertFails(setDoc(doc(alice(), 'users/alice'), { publicName: 'x'.repeat(41) }));
    await assertFails(setDoc(doc(alice(), 'users/alice'), { publicName: 'Alice', isAdmin: true }));
    await assertFails(getDoc(doc(bob(), 'users/alice')));
  });
});

describe.skipIf(!hasEmulator)('shared decks', () => {
  it('lets anyone (even signed out) open public and unlisted decks by link', async () => {
    await seedDeck('pub-aaaaaa');
    await seedDeck('unl-bbbbbb', { visibility: 'unlisted' });
    for (const db of [anon(), bob()]) {
      await assertSucceeds(getDoc(doc(db, 'publicDecks/pub-aaaaaa')));
      await assertSucceeds(getDoc(doc(db, 'publicDecks/unl-bbbbbb')));
      await assertSucceeds(getDocs(collection(db, 'publicDecks/unl-bbbbbb/chunks')));
    }
  });

  it('never exposes private or hidden decks to others', async () => {
    await seedDeck('prv-cccccc', { visibility: 'private' });
    await seedDeck('hid-dddddd', { hidden: true });
    await assertFails(getDoc(doc(bob(), 'publicDecks/prv-cccccc')));
    await assertFails(getDocs(collection(bob(), 'publicDecks/prv-cccccc/chunks')));
    await assertFails(getDoc(doc(anon(), 'publicDecks/hid-dddddd')));
    // The owner still sees both.
    await assertSucceeds(getDoc(doc(alice(), 'publicDecks/prv-cccccc')));
    await assertSucceeds(getDocs(collection(alice(), 'publicDecks/hid-dddddd/chunks')));
  });

  it('only allows listing public decks, so unlisted links cannot be enumerated', async () => {
    await seedDeck('pub-aaaaaa');
    await seedDeck('unl-bbbbbb', { visibility: 'unlisted' });
    await assertSucceeds(getDocs(query(collection(anon(), 'publicDecks'), where('visibility', '==', 'public'), where('hidden', '==', false), limit(10))));
    await assertFails(getDocs(query(collection(anon(), 'publicDecks'), limit(10))));
    await assertFails(getDocs(query(collection(bob(), 'publicDecks'), where('visibility', '==', 'unlisted'))));
    await assertSucceeds(getDocs(query(collection(alice(), 'publicDecks'), where('ownerUid', '==', 'alice'))));
  });

  it('allows reading a missing deck id (used to claim a new link) without revealing anything', async () => {
    await assertSucceeds(getDoc(doc(bob(), 'publicDecks/does-not-exist')));
  });

  it('lets only the owner create and edit, and prevents taking over or self-unhiding', async () => {
    await assertSucceeds(setDoc(doc(alice(), 'publicDecks/new-eeeeee'), deckDoc('new-eeeeee', 'alice', { visibility: 'private' })));
    await assertFails(setDoc(doc(bob(), 'publicDecks/bobs-ffffff'), deckDoc('bobs-ffffff', 'alice')));
    await assertFails(setDoc(doc(alice(), 'publicDecks/pre-gggggg'), deckDoc('pre-gggggg', 'alice', { featured: true })));
    await assertFails(updateDoc(doc(bob(), 'publicDecks/new-eeeeee'), { title: 'Hijacked' }));
    await assertFails(updateDoc(doc(alice(), 'publicDecks/new-eeeeee'), { ownerUid: 'bob' }));
    await assertSucceeds(updateDoc(doc(alice(), 'publicDecks/new-eeeeee'), { visibility: 'public', title: 'Cells 2' }));

    await seedDeck('hid-dddddd', { hidden: true });
    await assertFails(updateDoc(doc(alice(), 'publicDecks/hid-dddddd'), { hidden: false }));
    await assertSucceeds(updateDoc(doc(admin(), 'publicDecks/hid-dddddd'), { hidden: false }));
  });

  it('lets only the owner write chunks', async () => {
    await seedDeck('pub-aaaaaa');
    await assertSucceeds(setDoc(doc(alice(), 'publicDecks/pub-aaaaaa/chunks/1'), { index: 1, cards: [] }));
    await assertFails(setDoc(doc(bob(), 'publicDecks/pub-aaaaaa/chunks/1'), { index: 1, cards: [] }));
    await assertFails(deleteDoc(doc(bob(), 'publicDecks/pub-aaaaaa')));
  });

  it('accepts one report per student and hides a deck at the threshold', async () => {
    await seedDeck('pub-aaaaaa', { reportCount: 2 });
    const report = (db: ReturnType<typeof bob>, uid: string, hide: boolean) => {
      const b = writeBatch(db);
      b.set(doc(db, `publicDecks/pub-aaaaaa/reports/${uid}`), { reason: 'spam', details: '', reporterUid: uid, createdAt: serverTimestamp() });
      b.update(doc(db, 'publicDecks/pub-aaaaaa'), hide ? { reportCount: increment(1), hidden: true } : { reportCount: increment(1) });
      return b.commit();
    };
    // Cannot bump the count without a report document.
    await assertFails(updateDoc(doc(bob(), 'publicDecks/pub-aaaaaa'), { reportCount: increment(1) }));
    await assertSucceeds(report(bob(), 'bob', true));
    // Hidden now: gone from public reads, and a second report is refused.
    await assertFails(getDoc(doc(anon(), 'publicDecks/pub-aaaaaa')));
    await assertFails(report(bob(), 'bob', false));
    // Reports are not readable by other students.
    await assertFails(getDoc(doc(alice(), 'publicDecks/pub-aaaaaa/reports/bob')));
    await assertFails(report(anon() as never, 'anon', false));
  });

  it('does not let a reporter hide a deck before the threshold', async () => {
    await seedDeck('pub-aaaaaa', { reportCount: 0 });
    const db = bob();
    const b = writeBatch(db);
    b.set(doc(db, 'publicDecks/pub-aaaaaa/reports/bob'), { reason: 'spam', details: '', reporterUid: 'bob', createdAt: serverTimestamp() });
    b.update(doc(db, 'publicDecks/pub-aaaaaa'), { reportCount: increment(1), hidden: true });
    await assertFails(b.commit());
  });
});

describe.skipIf(!hasEmulator)('explore ranking', () => {
  it('refuses client-made publish dates', async () => {
    await assertFails(setDoc(doc(alice(), 'publicDecks/fake-hhhhhh'), { ...deckDoc('fake-hhhhhh', 'alice'), publishedAt: new Date('2099-01-01') }));
    await assertSucceeds(setDoc(doc(alice(), 'publicDecks/real-iiiiii'), { ...deckDoc('real-iiiiii', 'alice'), publishedAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(alice(), 'publicDecks/real-iiiiii'), { publishedAt: new Date('2099-01-01') }));
  });
});
