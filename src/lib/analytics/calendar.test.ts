import { describe, expect, it } from 'vitest';
import { addDays, dueByDay, monthGrid, nextDueAt } from './calendar';
import { dayKey } from '@/lib/utils';
import { newSrsState } from '@/lib/srs/fsrs';

const at = (d: number, h = 12, min = 0) => new Date(2026, 2, d, h, min).getTime(); // March 2026 (DST change month in many zones)
const card = (due: number, reps = 1) => ({ due, srs: { ...newSrsState(due), reps } });

describe('review calendar', () => {
  it('splits days at local midnight', () => {
    const due = dueByDay([card(at(10, 23, 59)), card(at(11, 0, 0))], at(9));
    expect(due.get(dayKey(at(10)))).toBe(1);
    expect(due.get(dayKey(at(11)))).toBe(1);
  });

  it('puts overdue cards on today and ignores unstudied cards', () => {
    const due = dueByDay([card(at(1)), card(at(10, 18)), card(at(1), 0)], at(10));
    expect([...due]).toEqual([[dayKey(at(10)), 2]]);
  });

  it('lays out whole Monday-first weeks with each day exactly once', () => {
    const weeks = monthGrid(2026, 2, [{ reviewedAt: at(29, 23, 30), correct: true }], [card(at(31))], at(29, 23, 45));
    const days = weeks.flat();
    expect(days.length % 7).toBe(0);
    expect(new Set(days.map((d) => d.key)).size).toBe(days.length);
    expect(days.filter((d) => d.inMonth)).toHaveLength(31);
    expect(new Date(days[0].date).getDay()).toBe(1);
    expect(days.find((d) => d.isToday)).toMatchObject({ reviews: 1, correct: 1, due: 0 });
    expect(days.find((d) => d.key === dayKey(at(31)))!.due).toBe(1);
  });

  it('steps calendar days and finds the next review', () => {
    expect(dayKey(addDays(at(28), 2))).toBe(dayKey(at(30)));
    expect(nextDueAt([card(at(1)), card(at(20)), card(at(15)), card(at(12), 0)], at(10))).toBe(at(15));
    expect(nextDueAt([card(at(1))], at(10))).toBeNull();
  });
});
