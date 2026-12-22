import { DECK_COLORS, DECK_ICONS, type DeckColor, type DeckIcon, type Flashcard, type ShareVisibility } from '@/types';

/**
 * Pure helpers for deck sharing (no Firebase imports, unit-tested).
 */

export const SUBJECTS = [
  'Biology',
  'Chemistry',
  'Physics',
  'Mathematics',
  'Computer science',
  'Medicine & health',
  'History',
  'Geography',
  'Economics & business',
  'Psychology',
  'Law',
  'Literature',
  'Languages',
  'Art & music',
  'Philosophy & religion',
  'Engineering',
  'Test prep',
  'Other',
] as const;

export const VISIBILITY_LABELS: Record<ShareVisibility, { label: string; description: string }> = {
  private: { label: 'Private', description: 'Only you can see this deck. The link does not work for anyone else.' },
  unlisted: { label: 'Anyone with the link', description: 'People with the link can view, study and copy it. It is not listed in Explore.' },
  public: { label: 'Public', description: 'Listed in the Explore library, and anyone with the link can view it.' },
};

/** URL-safe slug from a deck name: "Biology – Cell Structure!" → "biology-cell-structure". */
export function slugify(name: string): string {
  const base = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/g, '');
  return base || 'deck';
}

const ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789';

export function randomSuffix(length = 14): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => ALPHABET[b % ALPHABET.length]).join('');
}

/** A unique, persistent link id. The random part makes it unguessable and collision-free. */
export function makeSlug(name: string): string {
  return `${slugify(name)}-${randomSuffix()}`;
}

export function isValidSlug(slug: string): boolean {
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) && slug.length <= 64;
}

/** The link people open: works on any static host via the hash route. */
export function shareUrl(slug: string, base?: string): string {
  const origin =
    base ??
    (typeof window !== 'undefined' ? `${window.location.origin}${(import.meta.env.BASE_URL as string | undefined) ?? '/'}` : '/');
  return `${origin.replace(/\/?$/, '/')}#/deck/${slug}`;
}

/**
 * The writes needed to apply a sharing choice, in order. Access is always
 * narrowed before any content is uploaded, and going private uploads nothing.
 */
export function sharingSteps(current: ShareVisibility | null, next: ShareVisibility): Array<'setVisibility' | 'publish'> {
  if (current === null) return ['publish'];
  if (next === 'private') return ['setVisibility'];
  const narrowing = current === 'public' && next === 'unlisted';
  return narrowing ? ['setVisibility', 'publish'] : ['publish'];
}

/* --------------------------------- search --------------------------------- */

const STOP_WORDS = new Set(['a', 'an', 'and', 'the', 'of', 'to', 'in', 'for', 'on', 'with', 'by', 'at', 'from', 'deck', 'cards', 'flashcards']);

/** Lower-cased words of a text, without accents and stop words. */
export function words(text: string): string[] {
  return text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 2 && !STOP_WORDS.has(w));
}

/**
 * Tokens stored on a public deck for search. Firestore has no full-text
 * search, so each word and its prefixes (from 2 letters) are stored and a
 * query matches one token with array-contains.
 */
export function searchTokens(title: string, subject: string, tags: string[], description = ''): string[] {
  const out = new Set<string>();
  const add = (w: string) => {
    for (let i = 2; i <= Math.min(w.length, 15); i++) out.add(w.slice(0, i));
  };
  [...words(title), ...words(subject), ...tags.flatMap((t) => words(t))].forEach(add);
  words(description).slice(0, 20).forEach((w) => out.add(w));
  return [...out].slice(0, 200);
}

/** The single token used in the Firestore query (the longest search word). */
export function primarySearchToken(query: string): string | null {
  const ws = words(query).sort((a, b) => b.length - a.length);
  return ws[0] ? ws[0].slice(0, 15) : null;
}

/** Client-side check for the remaining words of a multi-word search. */
export function matchesSearch(deck: { title: string; subject: string; tags: string[]; description: string }, query: string): boolean {
  const hay = new Set(words(`${deck.title} ${deck.subject} ${deck.tags.join(' ')} ${deck.description}`));
  const hayList = [...hay];
  return words(query).every((w) => hay.has(w) || hayList.some((h) => h.startsWith(w)));
}

export function normaliseTag(tag: string): string {
  return tag.trim().toLowerCase().replace(/\s+/g, '-').slice(0, 30);
}

/* --------------------------------- chunks --------------------------------- */

/** A card as published: content only, never the owner's study progress. */
export interface SharedCard {
  id: string;
  question: string;
  answer: string;
  explanation: string;
  hint: string;
  tags: string[];
  aliases: string[];
  questionImage: string | null;
  answerImage: string | null;
}

export function toSharedCard(c: Flashcard): SharedCard {
  return {
    id: c.id,
    question: c.question,
    answer: c.answer,
    explanation: c.explanation,
    hint: c.hint,
    tags: c.tags,
    aliases: c.aliases,
    questionImage: c.questionImage,
    answerImage: c.answerImage,
  };
}

/**
 * Split cards into documents well under Firestore's 1 MiB limit, so a
 * 300-card deck costs a couple of reads instead of 300.
 */
export function chunkCards(cards: SharedCard[], maxBytes = 700_000, maxCards = 250): SharedCard[][] {
  const chunks: SharedCard[][] = [];
  let current: SharedCard[] = [];
  let size = 0;
  for (const c of cards) {
    const s = JSON.stringify(c).length * 1.1;
    if (current.length && (size + s > maxBytes || current.length >= maxCards)) {
      chunks.push(current);
      current = [];
      size = 0;
    }
    current.push(c);
    size += s;
  }
  if (current.length) chunks.push(current);
  return chunks;
}

/* ------------------------------ sanitisation ------------------------------ */

// Shared decks are written by other people and must be treated as untrusted:
// anyone signed in can write a document straight to the API.

export function safeColor(v: unknown): DeckColor {
  return DECK_COLORS.includes(v as DeckColor) ? (v as DeckColor) : 'orange';
}

export function safeIcon(v: unknown): DeckIcon {
  return DECK_ICONS.includes(v as DeckIcon) ? (v as DeckIcon) : 'book';
}

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '');
const strList = (v: unknown, maxItems: number, maxLen: number): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, maxItems).map((x) => x.slice(0, maxLen)) : [];

/** Only images we produce: inline data URLs or Firebase Storage download links. */
export function safeImage(v: unknown, allowLocalEmulator = false): string | null {
  if (typeof v !== 'string') return null;
  if (v.startsWith('data:image/') && v.length < 6_000_000) return v;
  if (v.startsWith('https://firebasestorage.googleapis.com/')) return v;
  if (allowLocalEmulator && /^http:\/\/(127\.0\.0\.1|localhost):9199\//.test(v)) return v;
  return null;
}

/** Coerce one shared card from a document into a well-formed card, or drop it. */
export function sanitiseSharedCard(raw: unknown, allowLocalEmulator = false): SharedCard | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const question = str(r.question, 20_000);
  const answer = str(r.answer, 20_000);
  if (!question.trim() && !answer.trim()) return null;
  return {
    id: str(r.id, 64) || randomSuffix(12),
    question,
    answer,
    explanation: str(r.explanation, 20_000),
    hint: str(r.hint, 2_000),
    tags: strList(r.tags, 30, 60),
    aliases: strList(r.aliases, 30, 200),
    questionImage: safeImage(r.questionImage, allowLocalEmulator),
    answerImage: safeImage(r.answerImage, allowLocalEmulator),
  };
}

/* ------------------------------- moderation ------------------------------- */

// A short list of unambiguous slurs/obscenities. This is a first line of
// defence only; reports and manual review handle the rest.
const BLOCKED = ['fuck', 'shit', 'cunt', 'nigger', 'nigga', 'faggot', 'porn', 'xxx', 'kys'];

const EMAIL = /[^\s@]+@[^\s@]+\.[a-z]{2,}/i;
const PHONE = /(?:\+?\d[\s-]?){9,}/;

export interface PublishCheck {
  errors: string[];
  warnings: string[];
}

/** Checks run before a deck becomes visible to other people. */
export function checkPublishable(input: { title: string; description: string; tags: string[]; cards: Array<Pick<Flashcard, 'question' | 'answer' | 'explanation' | 'hint'>> }, visibility: ShareVisibility): PublishCheck {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (visibility === 'private') return { errors, warnings };
  if (input.title.trim().length < 3) errors.push('Give the deck a name of at least 3 characters.');
  if (input.title.length > 120) errors.push('The deck name is too long (120 characters max).');
  if (input.description.length > 1000) errors.push('The description is too long (1000 characters max).');
  if (!input.cards.length) errors.push('Add at least one card before sharing.');
  if (input.cards.length > 5000) errors.push('Decks over 5000 cards cannot be shared. Split it into smaller decks.');

  if (visibility === 'public') {
    const text = [input.title, input.description, input.tags.join(' '), ...input.cards.map((c) => `${c.question} ${c.answer} ${c.explanation} ${c.hint}`)].join(' ');
    const ws = new Set(words(text));
    if (BLOCKED.some((b) => ws.has(b))) errors.push('This deck contains language that is not allowed in the public library. You can still share it with a link.');
    if (input.title.trim().length < 6) warnings.push('A more descriptive name helps other students find your deck.');
    if (!input.description.trim()) warnings.push('Add a short description so students know what the deck covers.');
  }
  const personal = [input.title, input.description, ...input.cards.map((c) => `${c.question} ${c.answer}`)].some((t) => EMAIL.test(t) || PHONE.test(t));
  if (personal) warnings.push('Some cards look like they contain an email address or phone number. Check you are happy to share them.');
  return { errors, warnings };
}

export const REPORT_REASONS = [
  { value: 'inappropriate', label: 'Inappropriate or offensive' },
  { value: 'spam', label: 'Spam or advertising' },
  { value: 'incorrect', label: 'Seriously incorrect content' },
  { value: 'copyright', label: 'Copyright infringement' },
  { value: 'personal', label: 'Contains personal information' },
  { value: 'other', label: 'Something else' },
] as const;
export type ReportReason = (typeof REPORT_REASONS)[number]['value'];
