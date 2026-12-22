import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ChevronLeft, Copy, Info, Lock, RefreshCw, RotateCcw, WifiOff } from 'lucide-react';
import { CLOUD_ENABLED } from '@/cloud/config';
import { loadSharedDeck, type PublicDeck } from '@/cloud/sharingService';
import { newSrsState } from '@/lib/srs/fsrs';
import { isValidSlug, type SharedCard } from '@/lib/sharing/shared';
import { plural, shuffle } from '@/lib/utils';
import { usePreferences } from '@/state/preferences';
import type { Flashcard, StudyMode } from '@/types';
import { Button } from '@/components/ui/Button';
import { Badge, EmptyState, Progress, Segmented, Skeleton } from '@/components/ui/misc';
import { MODE_META } from '@/components/study/modeMeta';
import { StudyWriterProvider, previewWriter } from '@/components/study/StudyPersistence';
import { ClassicMode } from '@/components/study/ClassicMode';
import { WrittenMode } from '@/components/study/WrittenMode';
import { ChoiceMode } from '@/components/study/ChoiceMode';
import { MatchMode } from '@/components/study/MatchMode';
import { ExamMode } from '@/components/study/ExamMode';
import { MarkdownView } from '@/components/card/MarkdownView';
import type { ModeProps, ModeResult } from '@/components/study/types';
import { exploreErrorMessage, useSaveCopy } from './Explore';
import { PREVIEW_MODES } from './SharedDeck';

const MODES: Partial<Record<StudyMode, (p: ModeProps) => JSX.Element | null>> = {
  classic: ClassicMode,
  written: WrittenMode,
  choice: ChoiceMode,
  match: MatchMode,
  exam: ExamMode,
};

/** Shared cards as in-memory flashcards. They never touch the library database. */
export function toPreviewCards(slug: string, cards: SharedCard[], now = Date.now()): Flashcard[] {
  return cards.map((c, i) => {
    const srs = newSrsState(now);
    return {
      id: c.id,
      deckId: `shared:${slug}`,
      question: c.question,
      answer: c.answer,
      explanation: c.explanation ?? '',
      hint: c.hint ?? '',
      tags: c.tags ?? [],
      aliases: c.aliases ?? [],
      questionImage: c.questionImage ?? null,
      answerImage: c.answerImage ?? null,
      position: i,
      flagged: 0,
      srs,
      due: srs.due,
      createdAt: now,
      updatedAt: now,
    };
  });
}

type State = { status: 'loading' } | { status: 'not-found' } | { status: 'error'; message: string } | { status: 'ok'; deck: PublicDeck; raw: SharedCard[]; cards: Flashcard[] };

export function SharedStudyPage() {
  const { slug = '' } = useParams();
  const [search] = useSearchParams();
  const requested = search.get('mode') as StudyMode | null;
  const mode: StudyMode = requested && PREVIEW_MODES.includes(requested) ? requested : 'classic';
  const { prefs, ready } = usePreferences();
  const [state, setState] = useState<State>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [run, setRun] = useState(0);
  const [result, setResult] = useState<ModeResult | null>(null);
  // null = follow Settings.
  const [shuffleChoice, setShuffleChoice] = useState<boolean | null>(null);
  const shuffled = shuffleChoice ?? prefs.cardOrder === 'shuffled';
  /** Set while retrying only the cards answered incorrectly. */
  const [onlyIds, setOnlyIds] = useState<string[] | null>(null);

  useEffect(() => {
    if (!CLOUD_ENABLED || !ready) return;
    if (!isValidSlug(slug)) {
      setState({ status: 'not-found' });
      return;
    }
    let cancelled = false;
    setState({ status: 'loading' });
    loadSharedDeck(slug)
      .then((r) => {
        if (cancelled) return;
        if (r.status !== 'ok') return setState({ status: 'not-found' });
        setState({ status: 'ok', deck: r.deck, raw: r.cards, cards: toPreviewCards(slug, r.cards) });
      })
      .catch((e) => !cancelled && setState({ status: 'error', message: exploreErrorMessage(e) }));
    return () => {
      cancelled = true;
    };
  }, [slug, attempt, ready]);

  const ordered = useMemo(() => {
    if (state.status !== 'ok') return [];
    const chosen = onlyIds ? state.cards.filter((c) => onlyIds.includes(c.id)) : state.cards;
    return shuffled ? shuffle(chosen) : chosen;
    // A new run reshuffles.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, run, shuffled, onlyIds]);

  if (!CLOUD_ENABLED) {
    return <EmptyState icon={<Lock className="h-5 w-5" />} title="Shared decks need the online version" description="This copy of Foundy Flashcards runs only on your device." />;
  }

  const meta = MODE_META[mode];
  const header = (
    <div className="mb-4 flex items-center justify-between gap-3 sm:mb-5">
      <div className="flex min-w-0 items-center gap-2 sm:gap-3">
        <Link
          to={`/deck/${slug}`}
          className="-ml-1.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-subtle hover:text-fg coarse:h-11 coarse:w-11"
          aria-label="Back to the shared deck"
        >
          <ChevronLeft className="h-5 w-5" />
        </Link>
        <span className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent sm:flex">
          <meta.icon className="h-[18px] w-[18px]" aria-hidden />
        </span>
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold">{state.status === 'ok' ? state.deck.title : 'Shared deck'}</p>
          <p className="text-xs text-muted">{meta.label} · preview</p>
        </div>
      </div>
      {state.status === 'ok' && !result && <Badge tone="accent" className="shrink-0">{plural(state.cards.length, 'card')}</Badge>}
    </div>
  );

  if (state.status === 'loading' || !ready) {
    return (
      <div aria-busy="true" aria-label="Loading study session">
        <Skeleton className="mb-5 h-10 w-64" />
        <Skeleton className="h-72 w-full rounded-xl" />
      </div>
    );
  }

  if (state.status === 'not-found') {
    return (
      <EmptyState
        icon={<Lock className="h-5 w-5" />}
        title="This link doesn't work"
        description="The deck may be private or removed."
        action={
          <Link to="/explore" className="inline-flex h-10 items-center rounded-lg border border-border bg-surface px-4 text-sm font-medium hover:bg-subtle coarse:h-11">
            Browse the library
          </Link>
        }
      />
    );
  }

  if (state.status === 'error') {
    return (
      <EmptyState
        icon={<WifiOff className="h-5 w-5" />}
        title="Couldn't load this deck"
        description={state.message}
        action={
          <Button icon={<RefreshCw className="h-4 w-4" />} onClick={() => setAttempt((a) => a + 1)}>
            Retry
          </Button>
        }
      />
    );
  }

  if (!state.cards.length) {
    return (
      <div>
        {header}
        <EmptyState icon={<Info className="h-5 w-5" />} title="This deck has no cards yet" description="There is nothing to study." />
      </div>
    );
  }

  if (result) {
    return (
      <div>
        {header}
        <PreviewResults
          result={result}
          deck={state.deck}
          raw={state.raw}
          cards={state.cards}
          onRetryMissed={() => {
            setOnlyIds(result.missedCardIds);
            setResult(null);
            setRun((r) => r + 1);
          }}
          onRestart={() => {
            setOnlyIds(null);
            setResult(null);
            setRun((r) => r + 1);
          }}
        />
      </div>
    );
  }

  const Mode = MODES[mode]!;
  return (
    <div className="mx-auto max-w-3xl">
      {header}
      {mode !== 'match' && mode !== 'exam' && (
        <Segmented<'sequential' | 'shuffled'>
          label="Card order"
          className="mb-3"
          value={shuffled ? 'shuffled' : 'sequential'}
          onChange={(v) => {
            setShuffleChoice(v === 'shuffled');
            setRun((r) => r + 1);
          }}
          options={[
            { value: 'sequential', label: 'Sequential' },
            { value: 'shuffled', label: 'Shuffled' },
          ]}
        />
      )}
      <p className="mb-4 flex items-start gap-2 rounded-lg bg-subtle px-3 py-2 text-xs text-muted">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
        You're studying a shared deck. Answers aren't saved — save a copy to track progress and use spaced repetition.
      </p>
      <StudyWriterProvider value={previewWriter}>
        <Mode
          // Changing order restarts the run; nothing is saved in a preview.
          key={run}
          cards={ordered}
          pool={state.cards}
          deckIds={[]}
          sessionId={null}
          onComplete={(r) => {
            setResult(r);
            window.scrollTo({ top: 0 });
          }}
        />
      </StudyWriterProvider>
    </div>
  );
}

function PreviewResults({ result, deck, raw, cards, onRestart, onRetryMissed }: { result: ModeResult; deck: PublicDeck; raw: SharedCard[]; cards: Flashcard[]; onRestart: () => void; onRetryMissed: () => void }) {
  const navigate = useNavigate();
  const { save, saving } = useSaveCopy();
  const answered = result.correct + result.incorrect;
  const pct = answered ? Math.round((result.correct / answered) * 100) : 0;
  const missed = result.missedCardIds.map((id) => cards.find((c) => c.id === id)).filter((c): c is Flashcard => !!c);

  return (
    <div className="space-y-5">
      <section className="panel p-5 sm:p-6" aria-labelledby="results-title">
        <h2 id="results-title" className="text-lg font-semibold">
          {result.correct} of {answered || result.total} correct
        </h2>
        <p className="mt-1 text-sm text-muted">{pct}% · preview results are not saved</p>
        <Progress value={pct} label="Score" className="mt-3" tone={pct >= 80 ? 'success' : 'accent'} />
        {result.details && <div className="mt-4">{result.details}</div>}
        <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          <Button icon={<RotateCcw className="h-4 w-4" />} onClick={onRestart}>
            Study again
          </Button>
          {missed.length > 0 && (
            <Button variant="soft" onClick={onRetryMissed}>
              Review incorrect ({missed.length})
            </Button>
          )}
          <Button
            variant="outline"
            icon={<Copy className="h-4 w-4" />}
            loading={saving === deck.slug}
            onClick={async () => {
              const id = await save(deck, raw);
              if (id) navigate(`/decks/${id}`);
            }}
          >
            Save a copy to track progress
          </Button>
          <Link to={`/deck/${deck.slug}`} className="inline-flex h-10 items-center justify-center rounded-lg px-4 text-sm font-medium text-muted hover:bg-subtle hover:text-fg coarse:h-11">
            Back to deck
          </Link>
        </div>
      </section>

      {missed.length > 0 && (
        <section aria-labelledby="missed-title">
          <h2 id="missed-title" className="mb-3 text-sm font-semibold">
            To review ({missed.length})
          </h2>
          <ol className="panel divide-y divide-border overflow-hidden">
            {missed.map((c) => (
              <li key={c.id} className="grid gap-2 p-4 sm:grid-cols-2 sm:gap-6">
                <MarkdownView source={c.question} image={c.questionImage} className="text-sm" />
                <MarkdownView source={c.answer} image={c.answerImage} className="text-sm text-muted" />
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}
