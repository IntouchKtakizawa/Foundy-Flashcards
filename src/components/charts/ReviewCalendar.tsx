import { useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { addDays, monthGrid, type CalendarDay } from '@/lib/analytics/calendar';
import { cn, dayKey, pct, plural, startOfDay } from '@/lib/utils';
import type { Flashcard, ReviewLog } from '@/types';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/misc';

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

const longDate = (ts: number) => new Date(ts).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });

function describe(d: CalendarDay) {
  const parts = [];
  if (d.reviews) parts.push(`${plural(d.reviews, 'answer')} recorded, ${pct(d.correct, d.reviews)}% correct`);
  if (d.due) parts.push(`${plural(d.due, 'card')} ${d.isToday ? 'due today or overdue' : 'scheduled'}`);
  return parts.join('. ') || 'Nothing recorded or scheduled';
}

/** Month view: recorded answers for past days, scheduled reviews for today and later. */
export function ReviewCalendar({ reviews, cards }: { reviews: ReviewLog[]; cards: Flashcard[] }) {
  const today = startOfDay();
  const [selected, setSelected] = useState(today);
  const gridRef = useRef<HTMLDivElement>(null);
  const year = new Date(selected).getFullYear();
  const month = new Date(selected).getMonth();
  const weeks = useMemo(() => monthGrid(year, month, reviews, cards), [year, month, reviews, cards]);
  const current = weeks.flat().find((d) => d.key === dayKey(selected))!;

  if (!reviews.length && !cards.some((c) => c.srs.reps > 0)) {
    return <EmptyState className="py-8" icon={<CalendarDays className="h-5 w-5" />} title="Nothing on the calendar yet" description="Study with spaced repetition and your answers and upcoming review dates will appear here." />;
  }

  const select = (date: number, focus = false) => {
    setSelected(date);
    if (focus) requestAnimationFrame(() => gridRef.current?.querySelector<HTMLElement>(`[data-day="${dayKey(date)}"]`)?.focus());
  };
  const shiftMonth = (n: number) => {
    const first = new Date(year, month + n, 1);
    select(first.getFullYear() === new Date(today).getFullYear() && first.getMonth() === new Date(today).getMonth() ? today : first.getTime());
  };
  const onKey = (e: KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    if (!step) return;
    e.preventDefault();
    select(addDays(selected, step), true);
  };

  return (
    <div className="mx-auto max-w-md">
      <div className="mb-2 flex items-center justify-between gap-2">
        <Button size="icon-sm" variant="ghost" aria-label="Previous month" onClick={() => shiftMonth(-1)}>
          <ChevronLeft className="h-4 w-4" aria-hidden />
        </Button>
        <p className="text-sm font-semibold" aria-live="polite">
          {new Date(year, month, 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
        </p>
        <Button size="icon-sm" variant="ghost" aria-label="Next month" onClick={() => shiftMonth(1)}>
          <ChevronRight className="h-4 w-4" aria-hidden />
        </Button>
      </div>
      <div ref={gridRef} role="grid" aria-label="Review calendar. Use arrow keys to move between days." onKeyDown={onKey}>
        <div role="row" className="grid grid-cols-7 text-center text-[11px] font-medium text-muted">
          {WEEKDAYS.map((d) => (
            <span key={d} role="columnheader" aria-label={d} className="py-1">
              {d.slice(0, 2)}
            </span>
          ))}
        </div>
        {weeks.map((week) => (
          <div key={week[0].key} role="row" className="grid grid-cols-7">
            {week.map((d) => (
              <div key={d.key} role="gridcell" aria-selected={d.key === current.key} className="p-px">
                <button
                  type="button"
                  data-day={d.key}
                  tabIndex={d.key === current.key ? 0 : -1}
                  onClick={() => select(d.date)}
                  aria-label={`${longDate(d.date)}: ${describe(d)}`}
                  aria-current={d.isToday ? 'date' : undefined}
                  className={cn(
                    'flex h-12 w-full flex-col items-center justify-center rounded-lg border text-xs tabular-nums',
                    d.key === current.key ? 'border-accent' : 'border-transparent hover:border-border',
                    d.reviews > 0 && 'bg-accent-soft',
                    !d.inMonth && 'opacity-40',
                  )}
                >
                  <span className={cn(d.isToday && 'font-bold text-accent underline underline-offset-2')}>{new Date(d.date).getDate()}</span>
                  <span className="h-3.5 text-[10px] leading-[14px] text-muted">{d.date < today ? (d.reviews ? `${d.reviews}✓` : '') : d.due ? `${d.due} due` : d.reviews ? `${d.reviews}✓` : ''}</span>
                </button>
              </div>
            ))}
          </div>
        ))}
      </div>
      <div className="mt-3 rounded-lg bg-subtle/60 px-3 py-2 text-sm" role="status">
        <p className="font-medium">{longDate(current.date)}</p>
        <p className="text-xs text-muted">{describe(current)}</p>
      </div>
      <p className="mt-2 text-xs text-muted">✓ answers you recorded. “Due” is each studied card’s next scheduled review; dates move as you review, and archived decks are left out.</p>
    </div>
  );
}
