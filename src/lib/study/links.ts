import type { CardOrder, StudyMode } from '@/types';

export interface StudyLinkOptions {
  deckIds: string[];
  mode: StudyMode;
  /** Restrict the session to these cards (e.g. "revise incorrect cards"). */
  cardIds?: string[];
  /** Only cards marked for additional revision. */
  flaggedOnly?: boolean;
  /** Only cards whose most recent answer was incorrect. */
  missedOnly?: boolean;
  /** Card order for this session; absent = the Settings preference. */
  order?: CardOrder;
  /** Session goal in cards (0 = none); absent = the Settings preference. */
  goal?: number;
}

/**
 * Canonical URL for a study session:
 *   /study/session?decks=a,b&mode=srs[&cards=x,y][&flagged=1][&missed=1][&order=shuffled][&goal=20]
 */
export function studyHref({ deckIds, mode, cardIds, flaggedOnly, missedOnly, order, goal }: StudyLinkOptions): string {
  const p = new URLSearchParams();
  p.set('decks', deckIds.join(','));
  p.set('mode', mode);
  if (cardIds?.length) p.set('cards', cardIds.join(','));
  if (flaggedOnly) p.set('flagged', '1');
  if (missedOnly) p.set('missed', '1');
  if (order) p.set('order', order);
  if (goal !== undefined) p.set('goal', String(goal));
  return `/study/session?${p.toString()}`;
}

export function parseStudyParams(search: URLSearchParams): StudyLinkOptions {
  const modes: StudyMode[] = ['classic', 'srs', 'written', 'choice', 'match', 'exam'];
  const m = search.get('mode') as StudyMode | null;
  const orders: CardOrder[] = ['original', 'shuffled', 'difficult-first'];
  const order = search.get('order') as CardOrder | null;
  const goal = search.get('goal');
  return {
    deckIds: (search.get('decks') ?? '').split(',').filter(Boolean),
    mode: m && modes.includes(m) ? m : 'srs',
    cardIds: (search.get('cards') ?? '').split(',').filter(Boolean),
    flaggedOnly: search.get('flagged') === '1',
    missedOnly: search.get('missed') === '1',
    order: order && orders.includes(order) ? order : undefined,
    goal: goal !== null && /^\d{1,4}$/.test(goal) ? Number(goal) : undefined,
  };
}
