/** Plain-language descriptions of scheduling results. Presentation only: nothing here changes a schedule. */
import { DAY_MS, formatInterval, startOfDay } from '@/lib/utils';
import type { SrsState } from '@/types';
import { masteryLevel, type MasteryLevel } from './fsrs';

const calendarDays = (due: number, now: number) => Math.round((startOfDay(due) - startOfDay(now)) / DAY_MS);

/** "in about 10m", "tomorrow", "in 6 days (Fri, 2 Jan)". */
export function describeReturn(due: number, now = Date.now()): string {
  const ms = due - now;
  if (ms <= 0) return 'now';
  if (ms < 60_000) return 'in under a minute';
  const days = calendarDays(due, now);
  if (days === 0 || ms < DAY_MS / 2) return `in about ${formatInterval(ms)}`;
  if (days === 1) return 'tomorrow';
  const date = new Date(due).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', ...(days > 300 ? { year: 'numeric' } : {}) });
  return `in ${days} days (${date})`;
}

export interface ReturnGroup {
  label: string;
  count: number;
}

/** Bucket upcoming due times by calendar day. Empty buckets are dropped. */
export function groupReturns(dues: number[], now = Date.now()): ReturnGroup[] {
  const groups: ReturnGroup[] = ['Today', 'Tomorrow', 'Within a week', 'Later'].map((label) => ({ label, count: 0 }));
  for (const due of dues) {
    const d = calendarDays(due, now);
    groups[d <= 0 ? 0 : d === 1 ? 1 : d <= 7 ? 2 : 3].count++;
  }
  return groups.filter((g) => g.count > 0);
}

export function masteryCounts(cards: { srs: SrsState }[]): Record<MasteryLevel, number> {
  const out: Record<MasteryLevel, number> = { new: 0, learning: 0, familiar: 0, mastered: 0 };
  for (const c of cards) out[masteryLevel(c.srs)]++;
  return out;
}
