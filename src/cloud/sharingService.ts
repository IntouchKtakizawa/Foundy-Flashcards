import {
  collection,
  doc,
  getDocFromServer,
  getDocsFromServer,
  increment,
  limit,
  orderBy,
  query,
  serverTimestamp,
  startAfter,
  where,
  writeBatch,
  type DocumentData,
  type DocumentSnapshot,
  type QueryConstraint,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import type { Deck, DeckShare, Flashcard, ShareVisibility } from '@/types';
import {
  chunkCards,
  makeSlug,
  normaliseTag,
  primarySearchToken,
  safeColor,
  safeIcon,
  sanitiseSharedCard,
  searchTokens,
  toSharedCard,
  type ReportReason,
  type SharedCard,
} from '@/lib/sharing/shared';
import { ref } from 'firebase/storage';
import { REPORT_HIDE_THRESHOLD, USE_EMULATORS } from './config';
import { getFirebase } from './firebase';
import { ImageStore } from './images';

/**
 * Public deck sharing.
 *
 *   publicDecks/{slug}                 summary (title, author, counts, visibility…)
 *   publicDecks/{slug}/chunks/{n}      card content, ~250 cards per document
 *   publicDecks/{slug}/reports/{uid}   one report per signed-in student
 *
 * Shared decks are snapshots of card *content*. The owner's study progress and
 * private library never leave users/{uid}. Visibility is enforced by
 * firestore.rules: private decks are readable only by their owner, unlisted
 * ones by anyone with the exact link, and only public ones can be listed.
 */

export interface PublicDeck {
  slug: string;
  ownerUid: string;
  authorName: string;
  title: string;
  description: string;
  subject: string;
  tags: string[];
  color: Deck['color'];
  icon: Deck['icon'];
  cardCount: number;
  chunkCount: number;
  visibility: ShareVisibility;
  hidden: boolean;
  featured: boolean;
  reportCount: number;
  publishedAt: number | null;
  updatedAt: number | null;
}

const text = (v: unknown, fallback: string, max: number) => (typeof v === 'string' && v.trim() ? v.slice(0, max) : fallback);
const count = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);

/** Public deck documents are written by other people: coerce every field. */
function toPublicDeck(id: string, d: DocumentData): PublicDeck {
  return {
    slug: id,
    ownerUid: text(d.ownerUid, '', 128),
    authorName: text(d.authorName, 'A student', 40),
    title: text(d.title, 'Untitled deck', 120),
    description: typeof d.description === 'string' ? d.description.slice(0, 1000) : '',
    subject: text(d.subject, 'Other', 40),
    tags: Array.isArray(d.tags) ? d.tags.filter((t: unknown): t is string => typeof t === 'string').slice(0, 20).map((t: string) => t.slice(0, 30)) : [],
    color: safeColor(d.color),
    icon: safeIcon(d.icon),
    cardCount: count(d.cardCount),
    chunkCount: count(d.chunkCount),
    visibility: d.visibility === 'public' || d.visibility === 'unlisted' ? d.visibility : 'private',
    hidden: d.hidden === true,
    featured: d.featured === true,
    reportCount: Number(d.reportCount ?? 0),
    publishedAt: d.publishedAt?.toMillis?.() ?? null,
    updatedAt: d.updatedAt?.toMillis?.() ?? null,
  };
}

const deckRef = (slug: string) => doc(getFirebase().firestore, 'publicDecks', slug);
const chunksCol = (slug: string) => collection(getFirebase().firestore, 'publicDecks', slug, 'chunks');

/** Reads give up after this long so screens can offer Retry instead of spinning forever. */
const READ_TIMEOUT_MS = 20_000;

function timed<T>(p: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(Object.assign(new Error('Could not reach the library. Check your connection and try again.'), { code: 'unavailable' })), READ_TIMEOUT_MS);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

function isDenied(e: unknown) {
  return (e as { code?: string })?.code === 'permission-denied';
}

/* -------------------------------- publish -------------------------------- */

export interface PublishInput {
  uid: string;
  authorName: string;
  deck: Deck;
  cards: Flashcard[];
  visibility: ShareVisibility;
  subject: string;
  onProgress?: (message: string) => void;
}

async function publishImages(cards: SharedCard[], slug: string, onProgress?: (m: string) => void): Promise<SharedCard[]> {
  const { storage } = getFirebase();
  const withImages = cards.filter((c) => c.questionImage?.startsWith('data:') || c.answerImage?.startsWith('data:'));
  if (!withImages.length) return cards;
  if (!storage) {
    // No Storage bucket: images are left out of the shared copy (cards still work).
    return cards.map((c) => ({ ...c, questionImage: c.questionImage?.startsWith('data:') ? null : c.questionImage, answerImage: c.answerImage?.startsWith('data:') ? null : c.answerImage }));
  }
  const store = new ImageStore(storage, `publicDecks/${slug}/images`);
  let done = 0;
  const out: SharedCard[] = [];
  for (const c of cards) {
    const q = c.questionImage?.startsWith('data:') ? await store.uploadPublic(c.questionImage) : c.questionImage;
    const a = c.answerImage?.startsWith('data:') ? await store.uploadPublic(c.answerImage) : c.answerImage;
    if (q !== c.questionImage || a !== c.answerImage) onProgress?.(`Uploading images (${++done}/${withImages.length})…`);
    out.push({ ...c, questionImage: q, answerImage: a });
  }
  return out;
}

/**
 * Publish (or update) the shared snapshot of a deck. Returns the sharing
 * settings to store on the local deck. The slug is created once and never
 * changes, so links keep working across renames and re-shares.
 */
export async function publishDeck(input: PublishInput): Promise<DeckShare> {
  const { firestore } = getFirebase();
  const { deck, uid, visibility, subject } = input;
  const ordered = [...input.cards].sort((a, b) => a.position - b.position);
  const tags = [...new Set(deck.tags.map(normaliseTag).filter(Boolean))].slice(0, 20);
  const authorName = input.authorName.slice(0, 40) || 'A student';

  // 1. Claim (or confirm) the link. New decks start private, so nothing
  //    half-published is ever visible to others.
  input.onProgress?.('Preparing link…');
  let slug = deck.share?.slug ?? makeSlug(deck.name);
  let existing: DocumentSnapshot<DocumentData> | null = null;
  for (let attempt = 0; ; attempt++) {
    existing = await getDocFromServer(deckRef(slug)).catch((e) => {
      if (isDenied(e)) return null; // somebody else's private deck holds this slug
      throw e;
    });
    const ours = existing && (!existing.exists() || existing.get('ownerUid') === uid);
    if (ours) break;
    if (deck.share?.slug || attempt >= 2) throw new Error('This sharing link belongs to someone else. Please contact support.');
    slug = makeSlug(deck.name);
  }
  const isNew = !existing!.exists();
  const previousChunks = isNew ? 0 : Number(existing!.get('chunkCount') ?? 0);
  const base: DocumentData = {
    slug,
    ownerUid: uid,
    authorName,
    title: deck.name.slice(0, 120),
    description: deck.description.slice(0, 1000),
    subject,
    tags,
    color: deck.color,
    icon: deck.icon,
    searchTokens: searchTokens(deck.name, subject, tags, deck.description),
    updatedAt: serverTimestamp(),
  };
  if (isNew) {
    const claim = writeBatch(firestore);
    claim.set(deckRef(slug), { ...base, visibility: 'private', cardCount: 0, chunkCount: 0, hidden: false, featured: false, reportCount: 0, createdAt: serverTimestamp() });
    await claim.commit();
  }

  // 2. Images (Storage rules check that this deck is ours), then card chunks.
  input.onProgress?.('Preparing cards…');
  const cards = await publishImages(ordered.map(toSharedCard), slug, input.onProgress);
  const chunks = chunkCards(cards);
  input.onProgress?.('Publishing…');
  const total = Math.max(chunks.length, previousChunks);
  for (let i = 0; i < total; i += 400) {
    const batch = writeBatch(firestore);
    for (let n = i; n < Math.min(i + 400, total); n++) {
      if (n < chunks.length) batch.set(doc(chunksCol(slug), String(n)), { index: n, cards: chunks[n] });
      else batch.delete(doc(chunksCol(slug), String(n)));
    }
    await batch.commit();
  }

  // 3. Make it visible with the final counts.
  const summary: DocumentData = { ...base, visibility, cardCount: cards.length, chunkCount: chunks.length };
  if (visibility === 'public' && (isNew || !existing!.get('publishedAt'))) summary.publishedAt = serverTimestamp();
  const finish = writeBatch(firestore);
  finish.set(deckRef(slug), summary, { merge: true });
  await finish.commit();
  return { slug, visibility, subject, publishedAt: Date.now() };
}

/** Change who can open the link. "private" revokes access without deleting the link. */
export async function setVisibility(slug: string, visibility: ShareVisibility): Promise<void> {
  const batch = writeBatch(getFirebase().firestore);
  const patch: DocumentData = { visibility, updatedAt: serverTimestamp() };
  // Explore sorts by publishedAt, so a deck going public for the first time needs one.
  if (visibility === 'public') {
    const snap = await getDocFromServer(deckRef(slug));
    if (!snap.get('publishedAt')) patch.publishedAt = serverTimestamp();
  }
  batch.set(deckRef(slug), patch, { merge: true });
  await batch.commit();
}

/** Stop sharing and delete the shared copy's cards and images. The link stays reserved for you. */
export async function deleteSharedDeck(slug: string): Promise<void> {
  const { firestore, storage } = getFirebase();
  const snap = await getDocsFromServer(chunksCol(slug));
  const images = new Set<string>();
  snap.docs.forEach((d) =>
    (d.get('cards') as SharedCard[] | undefined)?.forEach((c) => {
      [c.questionImage, c.answerImage].forEach((u) => u && u.startsWith('https://') && images.add(u));
    }),
  );
  // Keep an empty, private placeholder instead of deleting the summary: the
  // link stays owned by you forever, so nobody who saw it can republish
  // different content under the same address.
  const batch = writeBatch(firestore);
  snap.docs.forEach((d) => batch.delete(d.ref));
  batch.set(deckRef(slug), { visibility: 'private', cardCount: 0, chunkCount: 0, description: '', searchTokens: [], updatedAt: serverTimestamp() }, { merge: true });
  await batch.commit();
  if (storage && images.size) {
    const store = new ImageStore(storage, `publicDecks/${slug}/images`);
    await Promise.all([...images].map((url) => store.remove(ref(storage, url).fullPath).catch(() => undefined)));
  }
}

/* --------------------------------- read ---------------------------------- */

export type LoadResult = { status: 'ok'; deck: PublicDeck; cards: SharedCard[] } | { status: 'not-found' } | { status: 'hidden' };

/** Load a shared deck by link. Works without signing in for unlisted and public decks. */
export async function loadSharedDeck(slug: string, opts: { cardsLimit?: number } = {}): Promise<LoadResult> {
  let snap;
  try {
    snap = await timed(getDocFromServer(deckRef(slug)));
  } catch (e) {
    if (isDenied(e)) return { status: 'not-found' };
    throw e;
  }
  if (!snap.exists()) return { status: 'not-found' };
  const deck = toPublicDeck(snap.id, snap.data());
  const constraints: QueryConstraint[] = [orderBy('index')];
  if (opts.cardsLimit) constraints.push(limit(1));
  const chunkSnap = await timed(getDocsFromServer(query(chunksCol(slug), ...constraints)));
  let cards = chunkSnap.docs
    .flatMap((d) => {
      const list = d.get('cards');
      return Array.isArray(list) ? list : [];
    })
    .map((c) => sanitiseSharedCard(c, USE_EMULATORS))
    .filter((c): c is SharedCard => c !== null);
  if (opts.cardsLimit) cards = cards.slice(0, opts.cardsLimit);
  return { status: 'ok', deck, cards };
}

/** Decks published by one owner (their "My published decks"). */
export async function listMyPublished(uid: string): Promise<PublicDeck[]> {
  const { firestore } = getFirebase();
  const snap = await timed(getDocsFromServer(query(collection(firestore, 'publicDecks'), where('ownerUid', '==', uid), orderBy('updatedAt', 'desc'), limit(100))));
  return snap.docs.map((d) => toPublicDeck(d.id, d.data()));
}

/* -------------------------------- explore -------------------------------- */

export interface ExploreQuery {
  search?: string;
  subject?: string;
  tag?: string;
  featured?: boolean;
  pageSize?: number;
}

export interface ExplorePage {
  decks: PublicDeck[];
  next: QueryDocumentSnapshot<DocumentData> | null;
}

/**
 * Public library query. Firestore supports one array-contains per query, so
 * the search word (or the tag) is matched on the server and the rest is
 * filtered on the client. Each query shape has an index in firestore.indexes.json.
 */
export async function exploreDecks(q: ExploreQuery, after: QueryDocumentSnapshot<DocumentData> | null = null): Promise<ExplorePage> {
  const { firestore } = getFirebase();
  const pageSize = q.pageSize ?? 24;
  const constraints: QueryConstraint[] = [where('visibility', '==', 'public'), where('hidden', '==', false)];
  const token = q.search ? primarySearchToken(q.search) : null;
  if (q.subject) constraints.push(where('subject', '==', q.subject));
  if (token) constraints.push(where('searchTokens', 'array-contains', token));
  else if (q.tag) constraints.push(where('tags', 'array-contains', normaliseTag(q.tag)));
  if (q.featured) constraints.push(where('featured', '==', true));
  constraints.push(orderBy('publishedAt', 'desc'), limit(pageSize));
  if (after) constraints.push(startAfter(after));
  const snap = await timed(getDocsFromServer(query(collection(firestore, 'publicDecks'), ...constraints)));
  return { decks: snap.docs.map((d) => toPublicDeck(d.id, d.data())), next: snap.docs.length === pageSize ? snap.docs[snap.docs.length - 1] : null };
}

/* -------------------------------- reports -------------------------------- */

/**
 * Report a public or unlisted deck. One report per student per deck (the
 * report id is the reporter's uid). Reaching the threshold hides the deck from
 * Explore until a moderator reviews it; the rules enforce all of this.
 */
export async function reportDeck(deck: PublicDeck, uid: string, reason: ReportReason, details: string): Promise<void> {
  const { firestore } = getFirebase();
  const reportRef = doc(firestore, 'publicDecks', deck.slug, 'reports', uid);
  const existing = await getDocFromServer(reportRef).catch(() => null);
  if (existing?.exists()) throw new Error('You have already reported this deck. Thank you — it is being looked at.');
  const batch = writeBatch(firestore);
  batch.set(reportRef, { reason, details: details.slice(0, 500), reporterUid: uid, createdAt: serverTimestamp() });
  const patch: DocumentData = { reportCount: increment(1) };
  if (deck.reportCount + 1 >= REPORT_HIDE_THRESHOLD) patch.hidden = true;
  batch.update(deckRef(deck.slug), patch);
  try {
    await batch.commit();
  } catch (e) {
    if (isDenied(e)) throw new Error('Could not send the report. You may have reported this deck already.');
    throw e;
  }
}
