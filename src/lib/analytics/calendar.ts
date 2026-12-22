import { dayKey, startOfDay } from '@/lib/utils';
import type { Flashcard, ReviewLog } from '@/types';

/**
 * Review calendar: past activity comes from recorded answers, the forecast from
 * each card's scheduled `due` date. All boundaries are local calendar days, built
 * with the Date constructor so 23h/25h (daylight saving) days stay correct.
 */
export interface CalendarDay {
  key: string;
  date: number;
  /** False for the leading/trailing days of neighbouring months. */
  inMonth: boolean;
  isToday: boolean;
  /** Answers recorded on this day. */
  reviews: number;
  correct: number;
  /** Cards scheduled for this day (today also holds everything overdue). */
  due: number;
}

export function addDays(ts: number, n: number): number {
  const d = new Date(ts);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n).getTime();
}

/** Scheduled reviews per local day. New cards have no review date yet, so they are left out. */
export function dueByDay(cards: Pick<Flashcard, 'due' | 'srs'>[], now = Date.now()): Map<string, number> {
  const today = startOfDay(now);
  const out = new Map<string, number>();
  for (const c of cards) {
    if (c.srs.reps === 0) continue;
    const key = dayKey(Math.max(c.due, today));
    out.set(key, (out.get(key) ?? 0) + 1);
  }
  return out;
}

/** Whole weeks (Monday first) covering the given month. */
export function monthGrid(
  year: number,
  month: number,
  reviews: Pick<ReviewLog, 'reviewedAt' | 'correct'>[],
  cards: Pick<Flashcard, 'due' | 'srs'>[],
  now = Date.now(),
): CalendarDay[][] {
  const due = dueByDay(cards, now);
  const done = new Map<string, { reviews: number; correct: number }>();
  for (const r of reviews) {
    const key = dayKey(r.reviewedAt);
    const d = done.get(key) ?? { reviews: 0, correct: 0 };
    d.reviews++;
    if (r.correct) d.correct++;
    done.set(key, d);
  }
  const first = new Date(year, month, 1);
  const lead = (first.getDay() + 6) % 7;
  const length = new Date(year, month + 1, 0).getDate();
  const todayKey = dayKey(now);
  const weeks: CalendarDay[][] = [];
  for (let i = 0; i < Math.ceil((lead + length) / 7) * 7; i++) {
    const d = new Date(year, month, 1 - lead + i);
    const key = dayKey(d);
    if (i % 7 === 0) weeks.push([]);
    weeks[weeks.length - 1].push({
      key,
      date: d.getTime(),
      inMonth: d.getMonth() === first.getMonth(),
      isToday: key === todayKey,
      reviews: done.get(key)?.reviews ?? 0,
      correct: done.get(key)?.correct ?? 0,
      due: due.get(key) ?? 0,
    });
  }
  return weeks;
}

/** Earliest scheduled review that is still in the future, or null. */
export function nextDueAt(cards: Pick<Flashcard, 'due' | 'srs'>[], now = Date.now()): number | null {
  let next: number | null = null;
  for (const c of cards) {
    if (c.srs.reps > 0 && c.due > now && (next === null || c.due < next)) next = c.due;
  }
  return next;
}
