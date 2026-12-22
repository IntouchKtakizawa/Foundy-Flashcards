import { useEffect, useMemo, useRef } from 'react';
import { Link } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { Check, CheckCircle2, Clock, Flag, House, RotateCcw, Target, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Stat } from '@/components/ui/misc';
import { masteryCounts } from '@/lib/srs/present';
import { goalStatus } from '@/lib/study/session';
import { MasteryBar } from './Mastery';
import { db } from '@/db/database';
import { useStudyWriter } from './StudyPersistence';
import { stripMarkdown } from '@/lib/markdown/render';
import { studyHref } from '@/lib/study/links';
import { cn, formatDuration, pct } from '@/lib/utils';
import { STUDY_MODE_LABELS, type StudyMode } from '@/types';
import type { ModeResult } from './types';

interface Props {
  result: ModeResult;
  durationMs: number;
  deckIds: string[];
  mode: StudyMode;
  onRestart: () => void;
  /** Session goal in cards; 0 = none. */
  goal?: number;
}

export function SessionResults({ result, durationMs, deckIds, mode, onRestart, goal = 0 }: Props) {
  const { setCardFlag } = useStudyWriter();
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => headingRef.current?.focus(), []);
  const deckCards = useLiveQuery(() => db.cards.where('deckId').anyOf(deckIds).toArray(), [deckIds.join(',')]);
  const counts = useMemo(() => (deckCards ? masteryCounts(deckCards) : null), [deckCards]);
  const byId = useMemo(() => new Map((deckCards ?? []).map((c) => [c.id, c])), [deckCards]);
  const missed = result.missedCardIds.map((id) => byId.get(id)).filter((c): c is NonNullable<typeof c> => !!c);
  const answered = result.correct + result.incorrect;
  const accuracy = answered ? pct(result.correct, answered) : null;

  const headline = result.total === 0 ? 'Session ended' : 'Session complete';
  const goalInfo = goalStatus(result.total, goal);

  const linkBtn = 'inline-flex h-10 coarse:h-11 items-center justify-center gap-2 rounded-lg px-4 text-sm font-medium transition-colors';

  return (
    <div className="mx-auto max-w-3xl">
      <div className="mb-6 flex items-start gap-3">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
          <Check className="h-5 w-5" aria-hidden />
        </span>
        <div>
          <h1 className="text-xl font-semibold" tabIndex={-1} ref={headingRef}>
            {headline}
          </h1>
          <p className="mt-0.5 text-sm text-muted">
            {STUDY_MODE_LABELS[mode]}
            {goalInfo && (goalInfo.reached ? ` · ${goalInfo.label}` : ` · ${result.total} of your ${goal}-card goal`)}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        <Stat label="Reviewed" value={result.total} icon={<Target className="h-4 w-4" />} />
        <Stat label="Correct" value={result.correct} icon={<CheckCircle2 className="h-4 w-4 text-success" />} />
        <Stat label="Incorrect" value={result.incorrect} icon={<XCircle className="h-4 w-4 text-danger" />} />
        <Stat label="Accuracy" value={accuracy === null ? '—' : `${accuracy}%`} hint={accuracy === null ? 'No answers were graded' : undefined} />
        <Stat label="Duration" value={formatDuration(durationMs)} icon={<Clock className="h-4 w-4" />} className="col-span-2 sm:col-span-1" />
      </div>

      {result.details && <div className="panel mt-4 p-4 sm:p-5">{result.details}</div>}

      <div className="panel mt-4 p-4 sm:p-5">
        <h2 className="mb-3 text-sm font-semibold">Deck mastery</h2>
        {counts ? <MasteryBar counts={counts} /> : <p className="text-sm text-muted">Loading…</p>}
        <p className="mt-2 text-xs text-muted">Based on spaced-repetition reviews only. "Mastered" means an estimated memory stability of at least 21 days.</p>
      </div>

      <div className="panel mt-4 p-4 sm:p-5">
        <h2 className="mb-3 text-sm font-semibold">
          Incorrect this session <span className="font-normal text-muted">({missed.length})</span>
        </h2>
        {missed.length === 0 ? (
          <p className="text-sm text-muted">{result.total ? 'Nothing missed this time.' : 'No cards were answered.'}</p>
        ) : (
          <ul className="divide-y divide-border">
            {missed.map((c) => (
              <li key={c.id} className="flex items-center gap-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{stripMarkdown(c.question)}</p>
                  <p className="truncate text-xs text-muted">{stripMarkdown(c.answer)}</p>
                </div>
                <Button
                  size="sm"
                  variant={c.flagged ? 'soft' : 'outline'}
                  icon={<Flag className="h-3.5 w-3.5" />}
                  aria-pressed={!!c.flagged}
                  onClick={() => setCardFlag(c.id, !c.flagged)}
                >
                  {c.flagged ? 'Marked' : 'Mark'}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="mt-6 flex flex-col gap-2 sm:flex-row sm:justify-end">
        <Link to="/" className={cn(linkBtn, 'border border-border bg-surface hover:bg-subtle')}>
          <House className="h-4 w-4" aria-hidden />
          Back to dashboard
        </Link>
        {missed.length > 0 ? (
          <Link to={studyHref({ deckIds, mode: 'classic', cardIds: missed.map((c) => c.id) })} className={cn(linkBtn, 'bg-accent-soft text-accent hover:bg-accent/15')}>
            Review incorrect ({missed.length})
          </Link>
        ) : null}
        <Button icon={<RotateCcw className="h-4 w-4" />} onClick={onRestart}>
          Restart
        </Button>
      </div>
    </div>
  );
}
