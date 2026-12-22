import { db } from './database';
import { addToTrash, restoreTrash } from './trash';
import { newSrsState, schedule } from '@/lib/srs/fsrs';
import { uid } from '@/lib/utils';
import {
  DEFAULT_PREFERENCES,
  type Deck,
  type DeckColor,
  type DeckIcon,
  type Flashcard,
  type Folder,
  type Grade,
  type ImportFormat,
  type Preferences,
  type ReviewLog,
  type StudyMode,
  type StudySession,
} from '@/types';

/* -------------------------------------------------------------------------- */
/* Decks                                                                      */
/* -------------------------------------------------------------------------- */

export interface DeckInput {
  name: string;
  description?: string;
  color?: DeckColor;
  icon?: DeckIcon;
  folderId?: string | null;
  tags?: string[];
  /** Set when saving a copy of somebody else's shared deck. */
  origin?: Deck['origin'];
}

export async function createDeck(input: DeckInput): Promise<Deck> {
  const now = Date.now();
  const deck: Deck = {
    id: uid(),
    name: input.name.trim() || 'Untitled deck',
    description: input.description?.trim() ?? '',
    color: input.color ?? 'orange',
    icon: input.icon ?? 'book',
    folderId: input.folderId ?? null,
    tags: input.tags ?? [],
    archived: 0,
    createdAt: now,
    updatedAt: now,
    lastStudiedAt: null,
    lastOpenedAt: now,
    ...(input.origin ? { origin: input.origin } : {}),
  };
  await db.decks.add(deck);
  return deck;
}

export async function updateDeck(id: string, patch: Partial<Omit<Deck, 'id' | 'createdAt'>>): Promise<void> {
  await db.decks.update(id, { ...patch, updatedAt: Date.now() });
}

export async function touchDeckOpened(id: string): Promise<void> {
  await db.decks.update(id, { lastOpenedAt: Date.now() });
}

export async function setDeckArchived(id: string, archived: boolean): Promise<void> {
  await updateDeck(id, { archived: archived ? 1 : 0 });
}

export async function duplicateDeck(id: string): Promise<Deck | null> {
  const deck = await db.decks.get(id);
  if (!deck) return null;
  const now = Date.now();
  const copy: Deck = {
    ...deck,
    id: uid(),
    name: `${deck.name} (copy)`,
    // A copy is a new deck: it must not claim the original's sharing link.
    share: null,
    archived: 0,
    createdAt: now,
    updatedAt: now,
    lastStudiedAt: null,
    lastOpenedAt: now,
  };
  const cards = await db.cards.where('deckId').equals(id).toArray();
  await db.transaction('rw', db.decks, db.cards, async () => {
    await db.decks.add(copy);
    await db.cards.bulkAdd(
      cards.map((c) => {
        const srs = newSrsState(now);
        return { ...c, id: uid(), deckId: copy.id, srs, due: srs.due, flagged: 0, createdAt: now, updatedAt: now };
      }),
    );
  });
  return copy;
}

export async function deleteDeck(id: string): Promise<string | null> {
  let trashId: string | null = null;
  await db.transaction('rw', [db.decks, db.cards, db.reviews, db.meta], async () => {
    const deck = await db.decks.get(id);
    if (deck) {
      const cards = await db.cards.where('deckId').equals(id).toArray();
      const reviews = await db.reviews.where('deckId').equals(id).toArray();
      trashId = await addToTrash({ kind: 'deck', label: deck.name, decks: [deck], cards, reviews });
    }
    await db.cards.where('deckId').equals(id).delete();
    await db.reviews.where('deckId').equals(id).delete();
    await db.decks.delete(id);
  });
  return trashId;
}

/** Move every card from `sourceIds` into `targetId` and delete the sources. */
export async function mergeDecks(targetId: string, sourceIds: string[]): Promise<number> {
  let moved = 0;
  await db.transaction('rw', [db.decks, db.cards, db.reviews], async () => {
    let pos = await nextPosition(targetId);
    for (const sid of sourceIds) {
      if (sid === targetId) continue;
      const cards = await db.cards.where('deckId').equals(sid).sortBy('position');
      for (const c of cards) {
        await db.cards.update(c.id, { deckId: targetId, position: pos++, updatedAt: Date.now() });
        moved++;
      }
      await db.reviews.where('deckId').equals(sid).modify({ deckId: targetId });
      await db.decks.delete(sid);
    }
    await db.decks.update(targetId, { updatedAt: Date.now() });
  });
  return moved;
}

/* -------------------------------------------------------------------------- */
/* Cards                                                                      */
/* -------------------------------------------------------------------------- */

export interface CardInput {
  question: string;
  answer: string;
  explanation?: string;
  hint?: string;
  tags?: string[];
  aliases?: string[];
  questionImage?: string | null;
  answerImage?: string | null;
}

async function nextPosition(deckId: string): Promise<number> {
  const last = await db.cards.where('[deckId+position]').between([deckId, -Infinity], [deckId, Infinity]).last();
  return last ? last.position + 1 : 0;
}

function buildCard(deckId: string, input: CardInput, position: number, now: number): Flashcard {
  const srs = newSrsState(now);
  return {
    id: uid(),
    deckId,
    question: input.question,
    answer: input.answer,
    explanation: input.explanation ?? '',
    hint: input.hint ?? '',
    tags: input.tags ?? [],
    aliases: input.aliases ?? [],
    questionImage: input.questionImage ?? null,
    answerImage: input.answerImage ?? null,
    position,
    flagged: 0,
    srs,
    due: srs.due,
    createdAt: now,
    updatedAt: now,
  };
}

export async function createCard(deckId: string, input: CardInput): Promise<Flashcard> {
  const now = Date.now();
  const card = buildCard(deckId, input, await nextPosition(deckId), now);
  await db.transaction('rw', db.cards, db.decks, async () => {
    await db.cards.add(card);
    await db.decks.update(deckId, { updatedAt: now });
  });
  return card;
}

export async function bulkAddCards(deckId: string, inputs: CardInput[]): Promise<number> {
  if (!inputs.length) return 0;
  const now = Date.now();
  await db.transaction('rw', db.cards, db.decks, async () => {
    let pos = await nextPosition(deckId);
    await db.cards.bulkAdd(inputs.map((i) => buildCard(deckId, i, pos++, now)));
    await db.decks.update(deckId, { updatedAt: now });
  });
  return inputs.length;
}

export async function updateCard(id: string, patch: Partial<CardInput>): Promise<void> {
  await db.cards.update(id, { ...patch, updatedAt: Date.now() });
}

export async function duplicateCard(id: string): Promise<Flashcard | null> {
  const card = await db.cards.get(id);
  if (!card) return null;
  // Insert directly after the original by shifting later cards down.
  const now = Date.now();
  const copy = buildCard(card.deckId, card, card.position + 1, now);
  await db.transaction('rw', db.cards, async () => {
    await db.cards
      .where('[deckId+position]')
      .between([card.deckId, card.position + 1], [card.deckId, Infinity])
      .modify((c) => {
        c.position += 1;
      });
    await db.cards.add(copy);
  });
  return copy;
}

export async function deleteCards(ids: string[]): Promise<string | null> {
  let trashId: string | null = null;
  await db.transaction('rw', db.cards, db.reviews, db.meta, db.decks, async () => {
    const cards = (await db.cards.bulkGet(ids)).filter((c): c is Flashcard => !!c);
    if (cards.length) {
      const reviews = await db.reviews.where('cardId').anyOf(ids).toArray();
      const label = cards.length === 1 ? cards[0].question.slice(0, 80) : `${cards.length} cards`;
      trashId = await addToTrash({ kind: 'cards', label, decks: [], cards, reviews });
      // A shared deck must show that it changed since it was last published.
      // Only for published decks: decks sync as whole records, so a needless bump
      // could overwrite a newer rename made on another device.
      for (const deck of await db.decks.bulkGet([...new Set(cards.map((c) => c.deckId))])) {
        if (deck?.share) await db.decks.update(deck.id, { updatedAt: Date.now() });
      }
    }
    await db.cards.bulkDelete(ids);
    await db.reviews.where('cardId').anyOf(ids).delete();
  });
  return trashId;
}

export async function reorderCards(deckId: string, orderedIds: string[]): Promise<void> {
  await db.transaction('rw', db.cards, async () => {
    for (let i = 0; i < orderedIds.length; i++) {
      await db.cards.update(orderedIds[i], { position: i });
    }
  });
  await db.decks.update(deckId, { updatedAt: Date.now() });
}

export async function moveCardsToDeck(ids: string[], targetDeckId: string): Promise<void> {
  await db.transaction('rw', db.cards, db.reviews, async () => {
    let pos = await nextPosition(targetDeckId);
    for (const id of ids) {
      await db.cards.update(id, { deckId: targetDeckId, position: pos++, updatedAt: Date.now() });
    }
    await db.reviews.where('cardId').anyOf(ids).modify({ deckId: targetDeckId });
  });
}

export async function setCardFlag(id: string, flagged: boolean): Promise<void> {
  await db.cards.update(id, { flagged: flagged ? 1 : 0 });
}

export async function resetCardProgress(ids: string[]): Promise<void> {
  const now = Date.now();
  await db.transaction('rw', db.cards, async () => {
    for (const id of ids) {
      const srs = newSrsState(now);
      await db.cards.update(id, { srs, due: srs.due });
    }
  });
}

/* -------------------------------------------------------------------------- */
/* Folders                                                                    */
/* -------------------------------------------------------------------------- */

export async function createFolder(name: string, color: DeckColor = 'slate'): Promise<Folder> {
  const now = Date.now();
  const folder: Folder = { id: uid(), name: name.trim() || 'New folder', color, createdAt: now, updatedAt: now };
  await db.folders.add(folder);
  return folder;
}

export async function renameFolder(id: string, name: string): Promise<void> {
  await db.folders.update(id, { name: name.trim() || 'Folder', updatedAt: Date.now() });
}

export async function deleteFolder(id: string): Promise<void> {
  await db.transaction('rw', db.folders, db.decks, async () => {
    await db.decks.where('folderId').equals(id).modify({ folderId: null });
    await db.folders.delete(id);
  });
}

/* -------------------------------------------------------------------------- */
/* Reviews & sessions                                                         */
/* -------------------------------------------------------------------------- */

export async function startSession(deckIds: string[], mode: StudyMode, total: number): Promise<StudySession> {
  const session: StudySession = {
    id: uid(),
    deckIds,
    mode,
    startedAt: Date.now(),
    endedAt: null,
    durationMs: 0,
    total,
    correct: 0,
    incorrect: 0,
    missedCardIds: [],
  };
  await db.sessions.add(session);
  return session;
}

export async function finishSession(
  id: string,
  result: { total: number; correct: number; incorrect: number; missedCardIds: string[]; durationMs: number },
): Promise<void> {
  const endedAt = Date.now();
  const session = await db.sessions.get(id);
  await db.transaction('rw', db.sessions, db.decks, async () => {
    await db.sessions.update(id, { ...result, endedAt });
    if (session) {
      for (const deckId of session.deckIds) await db.decks.update(deckId, { lastStudiedAt: endedAt });
    }
  });
}

/** Record a non-scheduling review (classic, written, choice, match, exam). */
export async function logReview(entry: Omit<ReviewLog, 'id' | 'reviewedAt' | 'grade' | 'prevState' | 'scheduledDays'> & { reviewedAt?: number }): Promise<void> {
  const log: ReviewLog = {
    id: uid(),
    grade: null,
    prevState: null,
    scheduledDays: null,
    reviewedAt: entry.reviewedAt ?? Date.now(),
    ...entry,
  };
  await db.reviews.add(log);
  await db.decks.update(entry.deckId, { lastStudiedAt: log.reviewedAt });
}

/** Apply an FSRS grade to a card and log it. Returns the updated card. */
export async function applySrsReview(
  card: Flashcard,
  grade: Grade,
  opts: { sessionId: string | null; durationMs: number; retention: number; now?: number },
): Promise<Flashcard> {
  const now = opts.now ?? Date.now();
  const next = schedule(card.srs, grade, now, opts.retention);
  const updated: Flashcard = { ...card, srs: next, due: next.due };
  const log: ReviewLog = {
    id: uid(),
    cardId: card.id,
    deckId: card.deckId,
    sessionId: opts.sessionId,
    mode: 'srs',
    correct: grade > 1,
    grade,
    durationMs: opts.durationMs,
    reviewedAt: now,
    prevState: card.srs.state,
    scheduledDays: next.scheduledDays,
  };
  await db.transaction('rw', db.cards, db.reviews, db.decks, async () => {
    await db.cards.update(card.id, { srs: next, due: next.due });
    await db.reviews.add(log);
    await db.decks.update(card.deckId, { lastStudiedAt: now });
  });
  return updated;
}

/* -------------------------------------------------------------------------- */
/* Preferences, imports, maintenance                                          */
/* -------------------------------------------------------------------------- */

export async function getPreferences(): Promise<Preferences> {
  const rec = await db.preferences.get('preferences');
  if (!rec) return { ...DEFAULT_PREFERENCES };
  const { id: _id, ...rest } = rec;
  return { ...DEFAULT_PREFERENCES, ...rest };
}

export async function savePreferences(patch: Partial<Preferences>): Promise<Preferences> {
  const current = await getPreferences();
  const next = { ...current, ...patch };
  await db.preferences.put({ id: 'preferences', ...next });
  return next;
}

export async function recordImport(entry: { source: string; format: ImportFormat; deckId: string; imported: number; skipped: number }): Promise<void> {
  await db.imports.add({ id: uid(), createdAt: Date.now(), ...entry });
}

export async function resetStudyStatistics(): Promise<void> {
  const now = Date.now();
  await db.transaction('rw', [db.reviews, db.sessions, db.cards, db.decks], async () => {
    // Per-record deletes (not clear()) so the change reaches other devices.
    await db.reviews.toCollection().delete();
    await db.sessions.toCollection().delete();
    await db.cards.toCollection().modify((c) => {
      const srs = newSrsState(now);
      c.srs = srs;
      c.due = srs.due;
      c.flagged = 0;
    });
    await db.decks.toCollection().modify({ lastStudiedAt: null });
  });
}

/**
 * Delete every deck, card and statistic in the active workspace. In an
 * account workspace the deletions are synced, so they also leave the cloud.
 * Records are deleted one by one (not with clear()) so sync can see them.
 */
export async function deleteAllData(): Promise<void> {
  await db.transaction('rw', [db.decks, db.cards, db.folders, db.reviews, db.sessions, db.preferences, db.imports, db.meta, db.sharedRefs], async () => {
    await Promise.all([
      db.decks.toCollection().delete(),
      db.cards.toCollection().delete(),
      db.folders.toCollection().delete(),
      db.reviews.toCollection().delete(),
      db.sessions.toCollection().delete(),
      db.preferences.toCollection().delete(),
      db.imports.toCollection().delete(),
      db.sharedRefs.toCollection().delete(),
      db.meta.clear(),
    ]);
  });
}

/* -------------------------------------------------------------------------- */
/* Bulk edits and reversible destructive actions                              */
/*                                                                            */
/* Everything here writes only the fields it names (never `put`), so progress  */
/* written by sync or another tab is left alone.                              */
/* -------------------------------------------------------------------------- */

/** Add and/or remove tags on many cards. Matching ignores case. Returns how many cards changed. */
export async function bulkEditTags(ids: string[], add: string[], remove: string[] = []): Promise<number> {
  const drop = new Set(remove.map((t) => t.toLowerCase()));
  let changed = 0;
  await db.transaction('rw', db.cards, async () => {
    for (const card of await db.cards.bulkGet(ids)) {
      if (!card) continue;
      const tags = card.tags.filter((t) => !drop.has(t.toLowerCase()));
      const have = new Set(tags.map((t) => t.toLowerCase()));
      for (const t of add) {
        if (have.has(t.toLowerCase())) continue;
        have.add(t.toLowerCase());
        tags.push(t);
      }
      if (tags.length === card.tags.length && tags.every((t, i) => t === card.tags[i])) continue;
      await db.cards.update(card.id, { tags, updatedAt: Date.now() });
      changed++;
    }
  });
  return changed;
}

export async function setCardsFlag(ids: string[], flagged: boolean): Promise<void> {
  await db.transaction('rw', db.cards, async () => {
    for (const id of ids) await db.cards.update(id, { flagged: flagged ? 1 : 0 });
  });
}

/** Move many decks into a folder (or out of any folder with `null`). */
export async function setDecksFolder(ids: string[], folderId: string | null): Promise<void> {
  await db.transaction('rw', db.decks, async () => {
    for (const id of ids) await db.decks.update(id, { folderId, updatedAt: Date.now() });
  });
}

export type CardContent = Required<CardInput>;
export type SaveResult = { status: 'saved' | 'missing' } | { status: 'conflict'; fields: (keyof CardContent)[] };

/**
 * Write only the fields in `patch`, and only if nobody else changed them since
 * `base` was read. A conflicting save writes nothing at all.
 */
export async function saveCardEdits(
  id: string,
  base: CardContent,
  patch: Partial<CardContent>,
  /** How `base` was derived from a stored card, so both sides compare alike. */
  read: (card: Flashcard) => CardContent = (card) => card,
): Promise<SaveResult> {
  const same = (a: unknown, b: unknown) => JSON.stringify(normalise(a)) === JSON.stringify(normalise(b));
  const normalise = (v: unknown): unknown => (typeof v === 'string' ? v.trim() : Array.isArray(v) ? v.map(normalise) : v);
  return db.transaction('rw', db.cards, async (): Promise<SaveResult> => {
    const card = await db.cards.get(id);
    if (!card) return { status: 'missing' };
    const stored = read(card);
    const keys = (Object.keys(patch) as (keyof CardContent)[]).filter((k) => !same(stored[k], patch[k]));
    const fields = keys.filter((k) => !same(stored[k], base[k]));
    if (fields.length) return { status: 'conflict', fields };
    if (keys.length) await db.cards.update(id, { ...Object.fromEntries(keys.map((k) => [k, patch[k]])), updatedAt: Date.now() });
    return { status: 'saved' };
  });
}

/** Reset progress and return a function that puts it back (for cards not reviewed since). */
export async function resetCardProgressWithUndo(ids: string[]): Promise<() => Promise<number>> {
  const now = Date.now();
  const before: Array<Pick<Flashcard, 'id' | 'srs' | 'due'>> = [];
  await db.transaction('rw', db.cards, async () => {
    for (const card of await db.cards.bulkGet(ids)) {
      if (!card) continue;
      before.push({ id: card.id, srs: card.srs, due: card.due });
      const srs = newSrsState(now);
      await db.cards.update(card.id, { srs, due: srs.due });
    }
  });
  return async () => {
    let restored = 0;
    await db.transaction('rw', db.cards, async () => {
      for (const b of before) {
        const card = await db.cards.get(b.id);
        if (!card || card.srs.reps !== 0 || card.srs.lastReview !== null) continue;
        await db.cards.update(b.id, { srs: b.srs, due: b.due });
        restored++;
      }
    });
    return restored;
  };
}

/**
 * `mergeDecks`, but the removed decks' details are kept in Recently deleted and
 * the returned `undo` puts every moved card back where it was.
 */
export async function mergeDecksWithUndo(targetId: string, sourceIds: string[]): Promise<{ moved: number; undo: () => Promise<void> }> {
  const sources = sourceIds.filter((id) => id !== targetId);
  let moved = 0;
  let decks: Deck[] = [];
  let cards: Array<Pick<Flashcard, 'id' | 'deckId' | 'position'>> = [];
  let reviews: Array<Pick<ReviewLog, 'id' | 'deckId'>> = [];
  const trashIds: string[] = [];

  await db.transaction('rw', [db.decks, db.cards, db.reviews, db.meta], async () => {
    const target = await db.decks.get(targetId);
    if (!target) throw new Error('The deck you chose to keep no longer exists.');
    decks = (await db.decks.bulkGet(sources)).filter((d): d is Deck => !!d);
    cards = (await db.cards.where('deckId').anyOf(sources).toArray()).map(({ id, deckId, position }) => ({ id, deckId, position }));
    reviews = (await db.reviews.where('deckId').anyOf(sources).toArray()).map(({ id, deckId }) => ({ id, deckId }));
    for (const deck of decks) {
      trashIds.push(await addToTrash({ kind: 'deck', label: `${deck.name} (merged into ${target.name})`, decks: [deck], cards: [], reviews: [] }));
    }
    moved = await mergeDecks(targetId, sources);
  });

  const undo = async () => {
    for (const id of trashIds) {
      // Already restored or discarded from Recently deleted: nothing to put back.
      if (await db.meta.get(`trash:${id}`)) await restoreTrash(id);
    }
    await db.transaction('rw', db.cards, db.reviews, db.decks, async () => {
      for (const c of cards) {
        if ((await db.cards.get(c.id))?.deckId === targetId && (await db.decks.get(c.deckId))) {
          await db.cards.update(c.id, { deckId: c.deckId, position: c.position, updatedAt: Date.now() });
        }
      }
      for (const r of reviews) {
        if (await db.decks.get(r.deckId)) await db.reviews.update(r.id, { deckId: r.deckId });
      }
    });
  };
  return { moved, undo };
}

/** `deleteFolder`, returning a function that recreates it and re-files the decks that were in it. */
export async function deleteFolderWithUndo(id: string): Promise<() => Promise<void>> {
  const folder = await db.folders.get(id);
  const deckIds = (await db.decks.where('folderId').equals(id).primaryKeys()) as string[];
  await deleteFolder(id);
  return async () => {
    if (!folder) return;
    await db.transaction('rw', db.folders, db.decks, async () => {
      const { _dirty, _lm, _lmP, ...record } = folder;
      if (!(await db.folders.get(id))) await db.folders.add(record);
      for (const deckId of deckIds) {
        if ((await db.decks.get(deckId))?.folderId === null) await db.decks.update(deckId, { folderId: id, updatedAt: Date.now() });
      }
    });
  };
}
