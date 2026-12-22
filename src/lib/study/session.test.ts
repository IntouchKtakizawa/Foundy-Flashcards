import { describe, expect, it } from 'vitest';
import { describeReturn, groupReturns, masteryCounts } from '@/lib/srs/present';
import { newSrsState } from '@/lib/srs/fsrs';
import { DAY_MS } from '@/lib/utils';
import { parseStudyParams, studyHref } from './links';
import { goalStatus, latestMissedIds } from './session';

const noon = new Date(2026, 0, 10, 12).getTime();

describe('incorrect-answer filter', () => {
  it('uses the most recent answer per card, whatever the order of the logs', () => {
    const ids = latestMissedIds([
      { cardId: 'a', correct: true, reviewedAt: 2 },
      { cardId: 'a', correct: false, reviewedAt: 1 },
      { cardId: 'b', correct: true, reviewedAt: 1 },
      { cardId: 'b', correct: false, reviewedAt: 2 },
    ]);
    expect([...ids]).toEqual(['b']);
  });
});

describe('session goal', () => {
  it('is absent without a goal and reports when reached', () => {
    expect(goalStatus(5, 0)).toBeNull();
    expect(goalStatus(3, 10)).toEqual({ reached: false, label: 'Goal: 3 of 10' });
    expect(goalStatus(10, 10)?.reached).toBe(true);
  });
});

describe('study links', () => {
  it('round-trips order, goal and the missed filter', () => {
    const href = studyHref({ deckIds: ['d'], mode: 'written', order: 'shuffled', goal: 20, missedOnly: true });
    expect(parseStudyParams(new URLSearchParams(href.split('?')[1]))).toMatchObject({ order: 'shuffled', goal: 20, missedOnly: true });
  });

  it('keeps "no goal" distinct from "use the default" and ignores junk', () => {
    expect(parseStudyParams(new URLSearchParams('goal=0')).goal).toBe(0);
    expect(parseStudyParams(new URLSearchParams('')).goal).toBeUndefined();
    expect(parseStudyParams(new URLSearchParams('goal=-4&order=x'))).toMatchObject({ goal: undefined, order: undefined });
  });
});

describe('schedule descriptions', () => {
  it('describes when a card returns', () => {
    expect(describeReturn(noon + 10 * 60_000, noon)).toBe('in about 10m');
    expect(describeReturn(noon + DAY_MS, noon)).toBe('tomorrow');
    expect(describeReturn(noon + 6 * DAY_MS, noon)).toMatch(/^in 6 days \(/);
  });

  it('groups due times and counts mastery from card state', () => {
    expect(groupReturns([noon, noon + DAY_MS, noon + 5 * DAY_MS, noon + 40 * DAY_MS], noon).map((g) => g.count)).toEqual([1, 1, 1, 1]);
    expect(masteryCounts([{ srs: newSrsState(noon) }]).new).toBe(1);
  });
});
