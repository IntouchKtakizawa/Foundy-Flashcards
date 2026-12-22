import { shuffle } from '@/lib/utils';
import type { CardOrder, Flashcard, ReviewLog } from '@/types';

/** Put cards in the order the learner chose. Never touches scheduling. */
export function orderCards(cards: Flashcard[], order: CardOrder, deckOrder: string[]): Flashcard[] {
  if (order === 'shuffled') return shuffle(cards);
  if (order === 'difficult-first') {
    return cards.slice().sort((a, b) => b.srs.lapses - a.srs.lapses || b.srs.difficulty - a.srs.difficulty || b.flagged - a.flagged);
  }
  const rank = new Map(deckOrder.map((id, i) => [id, i]));
  return cards.slice().sort((a, b) => (rank.get(a.deckId) ?? 0) - (rank.get(b.deckId) ?? 0) || a.position - b.position);
}

/**
 * Cards whose most recent recorded answer (in any mode) was incorrect.
 * Answering a card correctly later takes it off the list.
 */
export function latestMissedIds(reviews: Pick<ReviewLog, 'cardId' | 'correct' | 'reviewedAt'>[]): Set<string> {
  const latest = new Map<string, { correct: boolean; reviewedAt: number }>();
  for (const r of reviews) {
    const seen = latest.get(r.cardId);
    if (!seen || r.reviewedAt >= seen.reviewedAt) latest.set(r.cardId, r);
  }
  const out = new Set<string>();
  for (const [id, r] of latest) if (!r.correct) out.add(id);
  return out;
}

/** Progress towards an optional session goal. A goal of 0 means no goal. */
export function goalStatus(answered: number, goal: number): { reached: boolean; label: string } | null {
  if (goal <= 0) return null;
  const reached = answered >= goal;
  return { reached, label: reached ? `Goal of ${goal} reached` : `Goal: ${answered} of ${goal}` };
}
