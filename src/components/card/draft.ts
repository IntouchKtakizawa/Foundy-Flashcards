/**
 * Unsaved editor text, kept in localStorage so closing the tab never loses it.
 *
 * A draft holds only the fields the person changed, plus what each one held
 * when they started, so a newer saved card can be detected and never silently
 * overwritten. Images are left out: data URLs can exceed the storage quota.
 */
import type { CardContent } from '@/db/repo';
import { parseTags } from '@/lib/utils';

export interface FormState {
  question: string;
  answer: string;
  hint: string;
  explanation: string;
  tags: string;
  aliases: string;
  questionImage: string | null;
  answerImage: string | null;
}

export const EMPTY: FormState = { question: '', answer: '', hint: '', explanation: '', tags: '', aliases: '', questionImage: null, answerImage: null };

export const TEXT_FIELDS = ['question', 'answer', 'hint', 'explanation', 'tags', 'aliases'] as const;
const FIELDS = [...TEXT_FIELDS, 'questionImage', 'answerImage'] as const;
export type Field = (typeof FIELDS)[number];

export function toInput(f: FormState): CardContent {
  return {
    question: f.question.trim(),
    answer: f.answer.trim(),
    hint: f.hint.trim(),
    explanation: f.explanation.trim(),
    tags: parseTags(f.tags),
    aliases: f.aliases
      .split('|')
      .map((s) => s.trim())
      .filter(Boolean),
    questionImage: f.questionImage,
    answerImage: f.answerImage,
  };
}

export function toForm(c: CardContent): FormState {
  return {
    question: c.question,
    answer: c.answer,
    hint: c.hint,
    explanation: c.explanation,
    tags: c.tags.join(', '),
    aliases: c.aliases.join(' | '),
    questionImage: c.questionImage,
    answerImage: c.answerImage,
  };
}

/** Do these two forms hold the same value for a field once saved? */
export function sameField(a: FormState, b: FormState, k: Field): boolean {
  return JSON.stringify(toInput(a)[k]) === JSON.stringify(toInput(b)[k]);
}

export function changedFields(base: FormState, form: FormState): Field[] {
  return FIELDS.filter((k) => !sameField(base, form, k));
}

/** The content fields the person actually touched, ready to write. */
export function toPatch(base: FormState, form: FormState): Partial<CardContent> {
  const input = toInput(form);
  return Object.fromEntries(changedFields(base, form).map((k) => [k, input[k]]));
}

export function isValid(f: FormState): boolean {
  return !!(f.question.trim() || f.questionImage) && !!(f.answer.trim() || f.answerImage);
}

/**
 * Follow changes saved elsewhere (sync, another tab) in fields the person has
 * not edited. Edited fields keep both their text and their base, so a clash
 * is still reported at save time.
 */
export function rebase(base: FormState, form: FormState, stored: FormState): { base: FormState; form: FormState } {
  const next = { base: { ...base }, form: { ...form } };
  for (const k of FIELDS) {
    if (sameField(base, stored, k) || !sameField(base, form, k)) continue;
    Object.assign(next.base, { [k]: stored[k] });
    Object.assign(next.form, { [k]: stored[k] });
  }
  return next;
}

export interface Draft {
  values: Partial<FormState>;
  base: Partial<FormState>;
  at: number;
}

export const DRAFT_PREFIX = 'foundy:draft:';

/** Scoped by workspace: localStorage is shared by every account on the device. */
export function draftKey(workspace: string, deckId: string, cardId: string | undefined): string {
  return `${DRAFT_PREFIX}${workspace}:${cardId ?? `new:${deckId}`}`;
}

/** Returns false when the draft could not be stored (quota, private mode). */
export function writeDraft(key: string, base: FormState, form: FormState): boolean {
  const keys = changedFields(base, form).filter((k) => (TEXT_FIELDS as readonly string[]).includes(k));
  try {
    if (!keys.length) {
      localStorage.removeItem(key);
      return true;
    }
    const pick = (f: FormState) => Object.fromEntries(keys.map((k) => [k, f[k]]));
    const draft: Draft = { values: pick(form), base: pick(base), at: Date.now() };
    localStorage.setItem(key, JSON.stringify(draft));
    return true;
  } catch {
    return false;
  }
}

export function clearDraft(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    /* storage unavailable */
  }
}

/**
 * The draft worth offering for a card that currently holds `stored`, or null.
 * `newer` is true when the saved card changed after the draft was started.
 */
export function readDraft(key: string, stored: FormState): { draft: Draft; newer: boolean } | null {
  try {
    const draft = JSON.parse(localStorage.getItem(key) ?? 'null') as Draft | null;
    if (!draft?.values) return null;
    const keys = TEXT_FIELDS.filter((k) => typeof draft.values[k] === 'string' && !sameField(stored, { ...stored, [k]: draft.values[k] }, k));
    if (!keys.length) {
      clearDraft(key);
      return null;
    }
    const newer = keys.some((k) => !sameField(stored, { ...stored, [k]: draft.base?.[k] ?? '' }, k));
    return { draft, newer };
  } catch {
    return null;
  }
}
