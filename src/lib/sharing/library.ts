import { db } from '@/db/database';
import { bulkAddCards, createDeck } from '@/db/repo';
import type { Deck, DeckColor, DeckIcon, SharedRef } from '@/types';
import type { SharedCard } from './shared';

/** What the library needs to know about a shared deck. */
export interface SharedDeckMeta {
  slug: string;
  title: string;
  description: string;
  authorName: string;
  color: DeckColor;
  icon: DeckIcon;
  tags: string[];
  cardCount: number;
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

/** Keep a copy of a shared image inside the library so it works offline; fall back to the link. */
export async function localiseImage(url: string | null, timeoutMs = 15_000): Promise<string | null> {
  if (!url || !url.startsWith('https://')) return url;
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    const res = await fetch(url, { signal: ctrl.signal, credentials: 'omit' });
    clearTimeout(t);
    if (!res.ok) return url;
    const blob = await res.blob();
    if (!blob.type.startsWith('image/') || blob.size > 5 * 1024 * 1024) return url;
    return await blobToDataUrl(blob);
  } catch {
    return url;
  }
}

/** Remember that this deck was opened, for "Shared with me". */
export async function recordSharedOpen(meta: SharedDeckMeta): Promise<void> {
  const existing = await db.sharedRefs.get(meta.slug);
  const ref: SharedRef = {
    slug: meta.slug,
    title: meta.title,
    authorName: meta.authorName,
    cardCount: meta.cardCount,
    color: meta.color,
    icon: meta.icon,
    openedAt: Date.now(),
    savedDeckId: existing?.savedDeckId ?? null,
  };
  await db.sharedRefs.put(ref);
}

/** Personal copies already saved from this shared deck. */
export async function findSavedCopies(slug: string): Promise<Deck[]> {
  return db.decks.filter((d) => d.origin?.slug === slug).toArray();
}

/**
 * Save a personal copy: a normal deck in this library with brand-new study
 * progress. Later edits by the author do not change it, and studying it never
 * affects the original or anyone else.
 */
export async function saveSharedCopy(meta: SharedDeckMeta, cards: SharedCard[], onProgress?: (done: number, total: number) => void): Promise<string> {
  const localised: SharedCard[] = [];
  let i = 0;
  for (const c of cards) {
    localised.push({ ...c, questionImage: await localiseImage(c.questionImage), answerImage: await localiseImage(c.answerImage) });
    onProgress?.(++i, cards.length);
  }
  const deck = await createDeck({
    name: meta.title,
    description: meta.description,
    color: meta.color,
    icon: meta.icon,
    tags: meta.tags,
    origin: { slug: meta.slug, title: meta.title, authorName: meta.authorName, savedAt: Date.now() },
  });
  await bulkAddCards(
    deck.id,
    localised.map((c) => ({ question: c.question, answer: c.answer, explanation: c.explanation, hint: c.hint, tags: c.tags, aliases: c.aliases, questionImage: c.questionImage, answerImage: c.answerImage })),
  );
  await db.sharedRefs.put({
    slug: meta.slug,
    title: meta.title,
    authorName: meta.authorName,
    cardCount: cards.length,
    color: meta.color,
    icon: meta.icon,
    openedAt: Date.now(),
    savedDeckId: deck.id,
  });
  return deck.id;
}

export async function forgetSharedRef(slug: string): Promise<void> {
  await db.sharedRefs.delete(slug);
}
