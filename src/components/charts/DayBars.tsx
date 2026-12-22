import { cn } from '@/lib/utils';

/** Small labelled bar strip. Plain CSS, so the home screen does not load the chart library. */
export function DayBars({ data, label, unit, highlight }: { data: Array<{ key: string; label: string; value: number }>; label: string; unit: string; highlight: number }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  return (
    <ul className="flex items-end gap-1" aria-label={label}>
      {data.map((d, i) => (
        <li key={d.key} className="flex min-w-0 flex-1 flex-col items-center gap-1">
          <span className="text-[11px] tabular-nums text-muted" aria-hidden>
            {d.value || ''}
          </span>
          <span className="flex h-16 w-full items-end justify-center" aria-hidden>
            <span className={cn('w-full max-w-8 rounded-t-md', d.value === 0 ? 'h-px bg-border' : i === highlight ? 'bg-accent' : 'bg-accent/40')} style={d.value ? { height: `${Math.max(6, (d.value / max) * 100)}%` } : undefined} />
          </span>
          <span className={cn('max-w-full truncate text-[11px]', i === highlight ? 'font-semibold text-fg' : 'text-muted')} aria-hidden>
            {d.label}
          </span>
          <span className="sr-only">
            {d.label}: {d.value} {unit}
          </span>
        </li>
      ))}
    </ul>
  );
}
