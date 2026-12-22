import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Brain, Check, GraduationCap, Play, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge, Disclosure, EmptyState, PageHeader, SectionTitle, Segmented, Skeleton, Switch } from '@/components/ui/misc';
import { Input } from '@/components/ui/Field';
import { MasteryBar } from '@/components/study/Mastery';
import { ScheduleExplainer } from '@/components/study/ScheduleExplainer';
import { db } from '@/db/database';
import { masteryCounts } from '@/lib/srs/present';
import { latestMissedIds } from '@/lib/study/session';
import { DeckGlyph } from '@/components/deck/deckVisuals';
import { MODE_META, MODE_ORDER } from '@/components/study/modeMeta';
import { summariseCards, type DeckSummary } from '@/lib/analytics/stats';
import { parseStudyParams, studyHref } from '@/lib/study/links';
import { cn, plural } from '@/lib/utils';
import { groupByDeck, useAllCards, useDecks } from '@/state/data';
import { usePreferences } from '@/state/preferences';
import type { CardOrder, StudyMode } from '@/types';

export function StudyHubPage() {
  const decks = useDecks();
  const cards = useAllCards();
  const { prefs } = usePreferences();
  const navigate = useNavigate();
  const [search] = useSearchParams();
  const initial = useMemo(() => parseStudyParams(search), [search]);
  const presetMode = search.get('mode') ? initial.mode : null;

  const [selected, setSelected] = useState<Set<string>>(() => new Set(initial.deckIds));
  const [mode, setMode] = useState<StudyMode | null>(presetMode);
  const [flaggedOnly, setFlaggedOnly] = useState(initial.flaggedOnly ?? false);
  const [showArchived, setShowArchived] = useState(false);

  const effectiveMode = mode ?? prefs.defaultStudyMode;
  const [missedOnly, setMissedOnly] = useState(initial.missedOnly ?? false);
  const [orderChoice, setOrderChoice] = useState<CardOrder | null>(initial.order ?? null);
  const order = orderChoice ?? prefs.cardOrder;
  // null = follow the Settings default.
  const [goalInput, setGoalInput] = useState<string | null>(initial.goal !== undefined ? String(initial.goal) : null);
  const goalValue = goalInput ?? (prefs.sessionGoal ? String(prefs.sessionGoal) : '');
  const goal = Math.min(9999, Math.max(0, Math.floor(Number(goalValue) || 0)));
  const reviews = useLiveQuery(() => db.reviews.toArray(), []);
  const missedIds = useMemo(() => latestMissedIds(reviews ?? []), [reviews]);
  // Match and exam draw their own random order.
  const orderable = effectiveMode !== 'match' && effectiveMode !== 'exam';

  const summaries = useMemo(() => {
    const m = new Map<string, DeckSummary & { flaggedCount: number }>();
    if (!cards) return m;
    const now = Date.now();
    for (const [deckId, list] of groupByDeck(cards)) {
      m.set(deckId, { ...summariseCards(list, now), flaggedCount: list.filter((c) => c.flagged).length });
    }
    return m;
  }, [cards]);

  const sorted = useMemo(
    () => (decks ?? []).slice().sort((a, b) => (b.lastStudiedAt ?? b.updatedAt) - (a.lastStudiedAt ?? a.updatedAt)),
    [decks],
  );
  const visible = sorted.filter((d) => showArchived || !d.archived || selected.has(d.id));
  const archivedCount = sorted.filter((d) => d.archived).length;

  // Drop preselected ids that don't exist (e.g. a stale link).
  useEffect(() => {
    if (!decks) return;
    const ids = new Set(decks.map((d) => d.id));
    setSelected((s) => {
      const next = new Set([...s].filter((id) => ids.has(id)));
      return next.size === s.size ? s : next;
    });
  }, [decks]);

  const stat = (id: string) => summaries.get(id);
  const selectedIds = [...selected];
  const selectedDue = selectedIds.reduce((n, id) => n + (stat(id)?.due ?? 0), 0);
  const selectedNew = selectedIds.reduce((n, id) => n + (stat(id)?.newCount ?? 0), 0);
  const selectedFlagged = selectedIds.reduce((n, id) => n + (stat(id)?.flaggedCount ?? 0), 0);
  const selectedCards = useMemo(() => (cards ?? []).filter((c) => selected.has(c.deckId)), [cards, selected]);
  const selectedMissed = selectedCards.filter((c) => missedIds.has(c.id)).length;
  const studyable = selectedCards.filter((c) => (!flaggedOnly || c.flagged) && (!missedOnly || missedIds.has(c.id))).length;
  // Cards still in a deck that isn't archived whose latest answer was wrong.
  const activeDeckIds = new Set(sorted.filter((d) => !d.archived).map((d) => d.id));
  const missedCards = (cards ?? []).filter((c) => activeDeckIds.has(c.deckId) && missedIds.has(c.id));
  const filtered = flaggedOnly || missedOnly;
  const countNoun = missedOnly ? 'incorrect card' : flaggedOnly ? 'marked card' : 'card';

  const dueDecks = sorted.filter((d) => !d.archived && (stat(d.id)?.due ?? 0) > 0);
  const totalDue = dueDecks.reduce((n, d) => n + (stat(d.id)?.due ?? 0), 0);

  const toggle = (id: string) =>
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const start = () => {
    if (!selected.size || !studyable) return;
    navigate(studyHref({ deckIds: selectedIds, mode: effectiveMode, flaggedOnly, missedOnly, order: orderable ? orderChoice ?? undefined : undefined, goal: goalInput === null ? undefined : goal }));
  };

  if (!decks || !cards) {
    return (
      <div aria-busy="true">
        <Skeleton className="mb-6 h-8 w-40" />
        <div className="grid gap-4 lg:grid-cols-[1fr_340px]">
          <Skeleton className="h-80 rounded-xl" />
          <Skeleton className="h-80 rounded-xl" />
        </div>
      </div>
    );
  }

  if (!decks.length) {
    return (
      <div>
        <PageHeader title="Study" description="Choose decks and a study mode." />
        <EmptyState
          icon={<GraduationCap className="h-5 w-5" />}
          title="Nothing to study yet"
          description="Create a deck and add cards, or import a document with Foundy QuickImport to get started."
          action={
            <>
              <Link to="/decks/new" className="inline-flex h-10 items-center rounded-lg coarse:h-11 bg-accent px-4 text-sm font-medium text-accent-fg hover:bg-accent-strong">
                Create a deck
              </Link>
              <Link to="/import" className="inline-flex h-10 items-center rounded-lg coarse:h-11 border border-border bg-surface px-4 text-sm font-medium hover:bg-subtle">
                Import cards
              </Link>
            </>
          }
        />
      </div>
    );
  }

  const hint = !selected.size
    ? 'Choose at least one deck.'
    : !studyable
      ? filtered
        ? 'No cards match these filters.'
        : 'The selected decks have no cards yet.'
      : effectiveMode === 'srs' && selectedDue === 0 && selectedNew === 0
        ? 'Nothing is due — you can still study ahead.'
        : null;

  const summaryLine = selected.size
    ? `${plural(studyable, countNoun)} · ${MODE_META[effectiveMode].label}`
    : MODE_META[effectiveMode].label;

  return (
    <div>
      <PageHeader title="Study" description="Choose decks, pick a way to practise, then start." />

      {totalDue > 0 && (
        <section className="panel mb-6 flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5" aria-labelledby="due-now-title">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
              <Brain className="h-5 w-5" aria-hidden />
            </span>
            <div className="min-w-0">
              <h2 id="due-now-title" className="text-sm font-semibold">
                {plural(totalDue, 'card')} due now
              </h2>
              <p className="truncate text-sm text-muted">
                {dueDecks.length === 1 ? dueDecks[0].name : `Across ${plural(dueDecks.length, 'deck')}`}
              </p>
            </div>
          </div>
          <Button size="lg" icon={<Play className="h-4 w-4" />} className="w-full sm:w-auto" onClick={() => navigate(studyHref({ deckIds: dueDecks.map((d) => d.id), mode: 'srs' }))}>
            Review due cards
          </Button>
        </section>
      )}

      {missedCards.length > 0 && (
        <section className="panel mb-6 flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5" aria-labelledby="missed-title">
          <div className="min-w-0">
            <h2 id="missed-title" className="text-sm font-semibold">
              {plural(missedCards.length, 'card')} answered incorrectly
            </h2>
            <p className="text-sm text-muted">Based on your latest answer to each card.</p>
          </div>
          <Button
            variant="outline"
            icon={<RotateCcw className="h-4 w-4" />}
            className="w-full sm:w-auto"
            onClick={() => navigate(studyHref({ deckIds: [...new Set(missedCards.map((c) => c.deckId))], mode: 'classic', missedOnly: true }))}
          >
            Review incorrect
          </Button>
        </section>
      )}

      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <div className="min-w-0 space-y-6">
          <section aria-labelledby="pick-decks">
            <SectionTitle
              action={
                <Button variant="ghost" size="sm" onClick={() => setSelected(selected.size ? new Set() : new Set(visible.map((d) => d.id)))}>
                  {selected.size ? 'Clear' : 'Select all'}
                </Button>
              }
            >
              <span id="pick-decks">1. Choose decks</span>
            </SectionTitle>
            <ul className="panel divide-y divide-border overflow-hidden" role="group" aria-label="Decks">
              {visible.map((d) => {
                const s = stat(d.id);
                const checked = selected.has(d.id);
                return (
                  <li key={d.id}>
                    <label className={cn('flex min-h-[56px] cursor-pointer items-center gap-3 px-4 py-3 transition-colors', checked ? 'bg-accent-soft/50' : 'hover:bg-subtle/60')}>
                      <input type="checkbox" checked={checked} onChange={() => toggle(d.id)} className="h-4 w-4 shrink-0 cursor-pointer accent-[rgb(var(--accent))] coarse:h-5 coarse:w-5" />
                      <DeckGlyph icon={d.icon} color={d.color} size="sm" />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">
                          {d.name}
                          {d.archived ? <span className="ml-2 text-xs font-normal text-muted">Archived</span> : null}
                        </span>
                        <span className="block truncate text-xs text-muted">
                          {plural(s?.total ?? 0, 'card')} · {s?.newCount ?? 0} new
                          {s?.flaggedCount ? ` · ${s.flaggedCount} marked` : ''}
                        </span>
                      </span>
                      {(s?.due ?? 0) > 0 && <Badge tone="accent" className="shrink-0">{s?.due} due</Badge>}
                    </label>
                  </li>
                );
              })}
            </ul>
          </section>

          <section aria-labelledby="pick-mode">
            <SectionTitle>
              <span id="pick-mode">2. Choose how to practise</span>
            </SectionTitle>
            <div role="radiogroup" aria-labelledby="pick-mode" className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {MODE_ORDER.map((m) => {
                const meta = MODE_META[m];
                const active = effectiveMode === m;
                return (
                  <button
                    key={m}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setMode(m)}
                    className={cn(
                      'relative flex min-h-[64px] items-center gap-3 rounded-xl border p-3.5 pr-9 text-left transition-colors',
                      active ? 'border-accent bg-accent-soft/60 ring-1 ring-accent/30' : 'border-border bg-surface hover:border-accent/40',
                    )}
                  >
                    <span className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-lg', active ? 'bg-accent text-accent-fg' : 'bg-subtle text-muted')}>
                      <meta.icon className="h-[18px] w-[18px]" aria-hidden />
                    </span>
                    <span className="min-w-0">
                      <span className="flex flex-wrap items-center gap-1.5 text-sm font-semibold">
                        {meta.label}
                        {m === 'srs' && <Badge tone="accent">Recommended</Badge>}
                      </span>
                      <span className="mt-0.5 block text-xs leading-snug text-muted">{meta.description}</span>
                    </span>
                    {active && <Check className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-accent" aria-hidden />}
                  </button>
                );
              })}
            </div>
          </section>

          {selectedCards.length > 0 && (
            <section className="panel p-4" aria-label="Mastery of selected decks">
              <h2 className="mb-2 text-sm font-semibold">Mastery of selected decks</h2>
              <MasteryBar counts={masteryCounts(selectedCards)} />
              <p className="mt-2 text-xs text-muted">From spaced-repetition reviews only.</p>
            </section>
          )}

          <section aria-labelledby="session-options" className="panel space-y-4 p-4">
            <h2 id="session-options" className="text-sm font-semibold">
              Session options
            </h2>
            {orderable && (
              <div>
                <span className="field-label">Card order</span>
                <Segmented<CardOrder>
                  label="Card order"
                  className="flex w-full flex-wrap sm:inline-flex sm:w-auto"
                  value={order}
                  onChange={setOrderChoice}
                  options={[
                    { value: 'original', label: effectiveMode === 'srs' ? 'By urgency' : 'Sequential' },
                    { value: 'shuffled', label: 'Shuffled' },
                    ...(effectiveMode === 'srs' ? [] : [{ value: 'difficult-first' as const, label: 'Hardest first' }]),
                  ]}
                />
              </div>
            )}
            <div className="max-w-[16rem]">
              <Input label="Session goal (optional)" type="number" inputMode="numeric" min={0} max={9999} placeholder="No goal" value={goalValue} onChange={(e) => setGoalInput(e.target.value)} />
              <p className="field-hint">Cards to aim for. Stop whenever you like.</p>
            </div>
          </section>

          <ScheduleExplainer />

          <Disclosure summary="More options" hint="Filters and archived decks">
            <div className="space-y-4">
              <Switch
                checked={flaggedOnly}
                onChange={setFlaggedOnly}
                label="Only cards marked for revision"
                description={selected.size ? `${plural(selectedFlagged, 'card')} marked in the selected decks.` : 'Mark cards while studying to build a focused set.'}
              />
              <Switch
                checked={missedOnly}
                onChange={setMissedOnly}
                label="Only incorrect answers"
                description={selected.size ? `${plural(selectedMissed, 'card')} in the selected decks were answered incorrectly last time.` : 'Cards whose latest answer was wrong.'}
              />
              {archivedCount > 0 && <Switch checked={showArchived} onChange={setShowArchived} label={`Show archived decks (${archivedCount})`} />}
              <p className="text-xs text-muted">
                Defaults for card order and goal, new cards per day and answer checking live in <Link to="/settings" className="text-accent hover:underline">Settings</Link>.
              </p>
            </div>
          </Disclosure>
        </div>

        {/* Desktop: summary card beside the lists. */}
        <aside className="hidden lg:sticky lg:top-6 lg:block lg:self-start">
          <div className="panel p-5">
            <h2 className="text-sm font-semibold">3. Start</h2>
            <dl className="mt-3 space-y-2 text-sm">
              <div className="flex justify-between">
                <dt className="text-muted">Decks</dt>
                <dd className="font-medium tabular-nums">{selected.size}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted">{filtered ? 'Matching cards' : 'Cards'}</dt>
                <dd className="font-medium tabular-nums">{studyable}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-muted">Due · New</dt>
                <dd className="font-medium tabular-nums">
                  {selectedDue} · {selectedNew}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted">Mode</dt>
                <dd className="truncate font-medium">{MODE_META[effectiveMode].label}</dd>
              </div>
            </dl>
            <Button size="lg" className="mt-5 w-full" icon={<Play className="h-4 w-4" />} disabled={!selected.size || !studyable} onClick={start}>
              Start studying
            </Button>
            {hint && <p className="mt-2 text-center text-xs text-muted">{hint}</p>}
          </div>
        </aside>
      </div>

      {/* Phones and tablets: a sticky Start bar in thumb reach, above the bottom navigation. */}
      <div className="sticky bottom-[calc(64px+env(safe-area-inset-bottom))] z-20 -mx-4 mt-6 border-t border-border bg-bg/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6 md:bottom-0 md:pb-[calc(0.75rem+env(safe-area-inset-bottom))] lg:hidden">
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1 text-sm">
            <p className="truncate font-medium">{summaryLine}</p>
            <p className="truncate text-xs text-muted">{hint ?? `${plural(selected.size, 'deck')} selected`}</p>
          </div>
          <Button size="lg" icon={<Play className="h-4 w-4" />} disabled={!selected.size || !studyable} onClick={start} className="shrink-0">
            Start
          </Button>
        </div>
      </div>
    </div>
  );
}
