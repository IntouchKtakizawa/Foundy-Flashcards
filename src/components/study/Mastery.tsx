import { MASTERY_LABELS, type MasteryLevel } from '@/lib/srs/fsrs';
import { cn } from '@/lib/utils';

export const MASTERY_ORDER: MasteryLevel[] = ['mastered', 'familiar', 'learning', 'new'];

const FILL: Record<MasteryLevel, string> = { mastered: 'bg-success', familiar: 'bg-success/50', learning: 'bg-warning', new: 'bg-border' };

/** One card's level. The bars carry the level by count, not only by colour. */
export function MasteryIndicator({ level }: { level: MasteryLevel }) {
  const steps = 3 - MASTERY_ORDER.indexOf(level);
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-muted">
      <span className="flex items-end gap-0.5" aria-hidden>
        {[1, 2, 3].map((n) => (
          <span key={n} className={cn('w-1 rounded-sm', n === 1 ? 'h-1.5' : n === 2 ? 'h-2.5' : 'h-3.5', n <= steps ? FILL[level] : 'bg-border')} />
        ))}
      </span>
      {MASTERY_LABELS[level]}
    </span>
  );
}

/** Proportion of cards at each level, with a written legend. */
export function MasteryBar({ counts, className }: { counts: Record<MasteryLevel, number>; className?: string }) {
  const total = MASTERY_ORDER.reduce((n, l) => n + counts[l], 0);
  if (!total) return null;
  return (
    <div className={className}>
      <div className="flex h-2 gap-px overflow-hidden rounded-full bg-subtle" aria-hidden>
        {MASTERY_ORDER.map((l) => (counts[l] ? <span key={l} className={FILL[l]} style={{ width: `${(counts[l] / total) * 100}%` }} /> : null))}
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted" aria-label="Mastery">
        {MASTERY_ORDER.map((l) => (
          <li key={l} className="inline-flex items-center gap-1.5">
            <span className={cn('h-2 w-2 rounded-full', FILL[l])} aria-hidden />
            {MASTERY_LABELS[l]} <span className="tabular-nums text-fg">{counts[l]}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
