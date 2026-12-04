import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ArrowRight, BookOpen, Cloud, Compass, Flame, Globe, Layers, Link2, Plus, Sparkles, Upload, Users, Wand2 } from 'lucide-react';
import { useAllCards, useDecks, useReviews, useSessions, useSharedRefs, groupByDeck } from '@/state/data';
import { useAuth } from '@/state/auth';
import { useSync } from '@/state/sync';
import { CLOUD_ENABLED } from '@/cloud/config';
import { SyncStatusCard } from '@/components/account/SyncIndicator';
import { usePreferences } from '@/state/preferences';
import { useToast } from '@/state/toast';
import { accuracy, computeStreak, dailyActivity, summariseCards } from '@/lib/analytics/stats';
import { createSampleDeck } from '@/lib/sampleDeck';
import { studyHref } from '@/lib/study/links';
import { cn, DAY_MS, formatDuration, formatRelative, plural, startOfDay } from '@/lib/utils';
import { STUDY_MODE_LABELS } from '@/types';
import { Button } from '@/components/ui/Button';
import { Badge, Disclosure, EmptyState, Progress, SectionTitle, Skeleton } from '@/components/ui/misc';
import { DeckGlyph } from '@/components/deck/deckVisuals';
import { tooltipStyle, useChartColors } from '@/components/charts/useChartColors';

function greeting() {
  const h = new Date().getHours();
  if (h < 5) return 'Studying late';
  if (h < 12) return 'Good morning';
  if (h < 18) return 'Good afternoon';
  return 'Good evening';
}

export function DashboardPage() {
  const decks = useDecks();
  const cards = useAllCards();
  const reviews = useReviews(startOfDay() - 400 * DAY_MS);
  const sessions = useSessions();
  const { prefs } = usePreferences();
  const colors = useChartColors();
  const navigate = useNavigate();
  const toast = useToast();
  const [creatingSample, setCreatingSample] = useState(false);
  const sharedRefs = useSharedRefs();
  const auth = useAuth();
  const { active: syncActive } = useSync();
  const signedIn = auth.status === 'signedIn' && !!auth.user;
  const [underReview, setUnderReview] = useState<Set<string>>(new Set());

  const published = useMemo(() => (decks ?? []).filter((d) => d.share && d.share.visibility !== 'private').sort((a, b) => (b.share?.publishedAt ?? 0) - (a.share?.publishedAt ?? 0)), [decks]);
  const publishedKey = published.map((d) => d.share!.slug).join(',');
  const uid = signedIn ? auth.user!.uid : null;

  // Flag shared decks that were hidden after reports (best effort, online only).
  useEffect(() => {
    if (!uid || !publishedKey || !navigator.onLine) return;
    let cancelled = false;
    import('@/cloud/sharingService')
      .then((svc) => svc.listMyPublished(uid))
      .then((list) => {
        if (!cancelled) setUnderReview(new Set(list.filter((d) => d.hidden).map((d) => d.slug)));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [uid, publishedKey]);

  const loading = !decks || !cards || !reviews || !sessions;

  const data = useMemo(() => {
    if (!decks || !cards || !reviews || !sessions) return null;
    const now = Date.now();
    const active = decks.filter((d) => !d.archived);
    const activeIds = new Set(active.map((d) => d.id));
    const activeCards = cards.filter((c) => activeIds.has(c.deckId));
    const byDeck = groupByDeck(activeCards);
    const overall = summariseCards(activeCards, now);
    const today = startOfDay(now);
    const reviewsToday = reviews.filter((r) => r.reviewedAt >= today).length;
    const deckRows = active.map((d) => ({ deck: d, summary: summariseCards(byDeck.get(d.id) ?? [], now) }));
    const recommended = deckRows
      .filter((r) => r.summary.total > 0 && (r.summary.due > 0 || r.summary.newCount > 0 || r.summary.flagged > 0))
      .sort((a, b) => b.summary.due - a.summary.due || a.summary.masteryPct - b.summary.masteryPct || (a.deck.lastStudiedAt ?? 0) - (b.deck.lastStudiedAt ?? 0))
      .slice(0, 4);
    const recent = [...active]
      .filter((d) => d.lastOpenedAt)
      .sort((a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0))
      .slice(0, 5)
      .map((d) => ({ deck: d, summary: deckRows.find((r) => r.deck.id === d.id)!.summary }));
    const deckById = new Map(decks.map((d) => [d.id, d]));
    return {
      overall,
      totalCards: cards.length,
      totalDecks: active.length,
      archivedDecks: decks.length - active.length,
      acc: accuracy(reviews),
      streak: computeStreak(reviews, now),
      week: dailyActivity(reviews, 7, now),
      reviewsToday,
      recommended,
      recent,
      // Sessions sync between devices, so they also reveal decks studied elsewhere.
      recentlyStudied: (() => {
        const last = new Map<string, number>();
        for (const d of active) if (d.lastStudiedAt) last.set(d.id, d.lastStudiedAt);
        for (const s of sessions) {
          const t = s.endedAt ?? s.startedAt;
          for (const id of s.deckIds) if (activeIds.has(id) && t > (last.get(id) ?? 0)) last.set(id, t);
        }
        return active
          .filter((d) => last.has(d.id))
          .map((d) => ({ ...d, lastStudiedAt: last.get(d.id)! }))
          .sort((a, b) => b.lastStudiedAt - a.lastStudiedAt)
          .slice(0, 4);
      })(),
      deckIds: new Set(decks.map((d) => d.id)),
      recentSessions: sessions.filter((s) => s.endedAt).slice(0, 5).map((s) => ({ s, names: s.deckIds.map((id) => deckById.get(id)?.name).filter(Boolean) as string[] })),
      dueDeckIds: deckRows.filter((r) => r.summary.due > 0).map((r) => r.deck.id),
      newDeckIds: deckRows.filter((r) => r.summary.newCount > 0).map((r) => r.deck.id),
      // Decks that need attention first, then recently opened ones, up to five.
      deckList: [...recommended, ...recent.filter((r) => !recommended.some((x) => x.deck.id === r.deck.id)), ...deckRows]
        .filter((r, i, arr) => arr.findIndex((x) => x.deck.id === r.deck.id) === i)
        .slice(0, 5),
    };
  }, [decks, cards, reviews, sessions]);

  const startSample = async () => {
    setCreatingSample(true);
    try {
      const id = await createSampleDeck();
      toast.success('Starter deck created', 'Edit it, study it, or delete it whenever you like.');
      navigate(`/decks/${id}`);
    } catch (e) {
      toast.error('Could not create the starter deck', (e as Error).message);
    } finally {
      setCreatingSample(false);
    }
  };

  if (loading || !data) {
    return (
      <div className="space-y-6" aria-busy="true" aria-label="Loading dashboard">
        <Skeleton className="h-8 w-60" />
        <Skeleton className="h-40" />
        <div className="grid gap-4 lg:grid-cols-3">
          <Skeleton className="h-72 lg:col-span-2" />
          <Skeleton className="h-72" />
        </div>
      </div>
    );
  }

  const isNewUser = data.totalDecks === 0 && data.archivedDecks === 0;
  const targetPct = Math.min(100, (data.reviewsToday / Math.max(1, prefs.dailyTarget)) * 100);

  if (isNewUser) {
    const options = [
      { icon: Upload, title: 'Import cards', text: 'Paste your notes, or upload a DOCX, PDF, CSV or TXT file. Foundy turns them into cards.', onClick: () => navigate('/import'), primary: true },
      { icon: Plus, title: 'Create a deck', text: 'Start with an empty deck and type cards in one by one.', onClick: () => navigate('/decks/new') },
      { icon: Sparkles, title: 'Try a starter deck', text: 'A small sample deck to look around. Edit or delete it any time.', onClick: startSample, loading: creatingSample },
      ...(CLOUD_ENABLED ? [{ icon: Compass, title: 'Explore shared decks', text: 'Browse decks other students have published, study them, and save your own copy.', onClick: () => navigate('/explore') }] : []),
    ];
    return (
      <div className="mx-auto max-w-3xl">
        <p className="text-sm font-medium text-accent">Welcome to Foundy Flashcards</p>
        <h1 className="mt-1 text-2xl font-semibold sm:text-3xl">How do you want to start?</h1>
        <p className="mt-2 max-w-xl text-sm text-muted">
          Make a deck, add cards, then study a few minutes a day — Foundy works out what to review and when.{' '}
          {CLOUD_ENABLED
            ? signedIn
              ? 'Your decks are saved to your Google account and sync to every device you sign in on.'
              : 'Everything works on this device with no account. Sign in with Google any time to back up and sync across devices.'
            : 'Everything stays on this device; no account needed.'}
        </p>
        <div className={cn('mt-6 grid gap-3', options.length > 3 ? 'sm:grid-cols-2' : 'sm:grid-cols-3')}>
          {options.map((o) => (
            <button
              key={o.title}
              type="button"
              onClick={o.onClick}
              disabled={o.loading}
              className={cn(
                'group flex items-start gap-3 rounded-xl border p-4 text-left transition-colors disabled:opacity-60 sm:flex-col sm:p-5',
                o.primary ? 'border-accent/40 bg-accent-soft hover:border-accent' : 'border-border bg-surface hover:border-accent/40 hover:bg-subtle/60',
              )}
            >
              <span className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-xl', o.primary ? 'bg-accent text-accent-fg' : 'bg-accent-soft text-accent')}>
                <o.icon className="h-5 w-5" aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1 text-[15px] font-semibold">
                  {o.title}
                  <ArrowRight className="h-4 w-4 opacity-0 transition-opacity group-hover:opacity-100" aria-hidden />
                </span>
                <span className="mt-1 block text-sm text-muted">{o.loading ? 'Creating…' : o.text}</span>
              </span>
            </button>
          ))}
        </div>
      </div>
    );
  }

  const due = data.overall.due;
  const fresh = data.overall.newCount;
  const hero =
    due > 0
      ? { title: `${plural(due, 'card')} to review`, text: 'Reviewing now keeps them fresh in your memory.', cta: 'Start review', href: studyHref({ deckIds: data.dueDeckIds, mode: 'srs' }) }
      : fresh > 0
        ? { title: `${plural(fresh, 'new card')} to learn`, text: 'Nothing is due for review, so this is a good time to learn something new.', cta: 'Start learning', href: studyHref({ deckIds: data.newDeckIds, mode: 'srs' }) }
        : { title: 'You’re all caught up', text: data.overall.total ? 'Every card is scheduled for later. Practise anyway, or add more cards.' : 'Your decks are empty. Add some cards to start studying.', cta: data.overall.total ? 'Practise anyway' : 'Add cards', href: data.overall.total ? '/study' : '/import' };

  return (
    <div className="space-y-6">
      <div>
        <p className="text-xs font-medium text-muted">{new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}</p>
        <h1 className="mt-0.5 text-xl font-semibold sm:text-2xl">{greeting()}</h1>
      </div>

      {CLOUD_ENABLED && !signedIn && auth.status !== 'loading' && (
        <section className="flex flex-col gap-3 rounded-xl border border-border bg-surface px-4 py-3 sm:flex-row sm:items-center" aria-label="Cloud backup">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent">
            <Cloud className="h-[18px] w-[18px]" aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">Back up and sync with Google</p>
            <p className="text-xs text-muted">Your decks keep working on this device either way. Nothing is uploaded until you sign in.</p>
          </div>
          <Button size="sm" variant="soft" loading={auth.signingIn} onClick={auth.signIn} className="self-start sm:self-auto">
            Sign in with Google
          </Button>
        </section>
      )}
      {syncActive && <SyncStatusCard />}

      {/* Today: one obvious next step. */}
      <section className="panel overflow-hidden" aria-labelledby="today-title">
        <div className="flex flex-col gap-5 p-5 sm:p-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="min-w-0">
            <h2 id="today-title" className="text-lg font-semibold sm:text-xl">
              {hero.title}
            </h2>
            <p className="mt-1 max-w-md text-sm text-muted">{hero.text}</p>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row lg:shrink-0">
            <Button size="lg" icon={<BookOpen className="h-5 w-5" />} onClick={() => navigate(hero.href)} className="w-full sm:w-auto">
              {hero.cta}
            </Button>
            <Button size="lg" variant="outline" icon={<Plus className="h-5 w-5" />} onClick={() => navigate('/import')} className="w-full sm:w-auto">
              Add cards
            </Button>
          </div>
        </div>
        <div className="grid grid-cols-2 divide-x divide-border border-t border-border bg-subtle/40">
          <div className="flex items-center gap-3 px-5 py-3">
            <Flame className={cn('h-5 w-5 shrink-0', data.streak.current ? 'text-warning' : 'text-muted')} aria-hidden />
            <div className="min-w-0">
              <p className="text-sm font-semibold tabular-nums">{data.streak.current}-day streak</p>
              <p className="truncate text-xs text-muted">{data.streak.studiedToday ? 'Studied today' : data.streak.current ? 'Study today to keep it' : `Best: ${plural(data.streak.longest, 'day')}`}</p>
            </div>
          </div>
          <div className="min-w-0 px-5 py-3">
            <p className="truncate text-sm font-semibold tabular-nums">
              {data.reviewsToday} <span className="font-normal text-muted">/ {prefs.dailyTarget} cards today</span>
            </p>
            <Progress value={targetPct} label="Daily target progress" size="sm" className="mt-1.5" tone={targetPct >= 100 ? 'success' : 'accent'} />
          </div>
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <section className="min-w-0" aria-labelledby="decks-title">
          <SectionTitle
            action={
              <div className="flex items-center gap-1">
                <Button size="sm" variant="ghost" icon={<Plus className="h-4 w-4" />} onClick={() => navigate('/decks/new')}>
                  New deck
                </Button>
                <Link to="/decks" className="inline-flex min-h-8 items-center rounded-lg px-2 text-xs font-medium text-accent hover:underline coarse:min-h-11 coarse:text-sm">
                  All decks
                </Link>
              </div>
            }
          >
            <span id="decks-title">Your decks</span>
          </SectionTitle>
          {data.recentlyStudied.length > 0 && (
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-muted">Recently studied</span>
              {data.recentlyStudied.map((d) => (
                <Link
                  key={d.id}
                  to={`/decks/${d.id}`}
                  className="inline-flex min-h-8 max-w-[12rem] items-center gap-1.5 rounded-full border border-border bg-surface px-2.5 text-xs hover:border-accent/40 hover:text-accent coarse:min-h-11"
                  title={`Studied ${formatRelative(d.lastStudiedAt)}`}
                >
                  <DeckGlyph icon={d.icon} color={d.color} size="sm" className="!h-5 !w-5 !rounded-md" />
                  <span className="truncate">{d.name}</span>
                </Link>
              ))}
            </div>
          )}
          {data.deckList.length === 0 ? (
            <EmptyState icon={<Layers className="h-5 w-5" />} title="No active decks" description="Create a deck or import cards to get going." className="py-8" />
          ) : (
            <ul className="panel divide-y divide-border overflow-hidden">
              {data.deckList.map(({ deck, summary }) => (
                <li key={deck.id} className="flex items-center gap-3 px-4 py-3">
                  <DeckGlyph icon={deck.icon} color={deck.color} />
                  <Link to={`/decks/${deck.id}`} className="min-w-0 flex-1 py-1">
                    <span className="block truncate text-sm font-medium hover:text-accent">{deck.name}</span>
                    <span className="block truncate text-xs text-muted">
                      {summary.due > 0 ? `${summary.due} to review` : summary.newCount > 0 ? `${summary.newCount} new` : 'Nothing due'} · {plural(summary.total, 'card')} · {summary.masteryPct}% learned
                    </span>
                  </Link>
                  <Button
                    size="sm"
                    variant={summary.due ? 'primary' : 'soft'}
                    disabled={summary.total === 0}
                    onClick={() => navigate(studyHref({ deckIds: [deck.id], mode: summary.due || summary.newCount ? 'srs' : prefs.defaultStudyMode }))}
                  >
                    Study
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="panel min-w-0 p-5" aria-labelledby="week-title">
          <SectionTitle
            action={
              <Link to="/stats" className="inline-flex min-h-8 items-center text-xs font-medium text-accent hover:underline coarse:min-h-11 coarse:text-sm">
                See progress
              </Link>
            }
          >
            <span id="week-title">This week</span>
          </SectionTitle>
          <div className="h-44" role="img" aria-label={`Cards reviewed per day this week: ${data.week.map((d) => `${d.label} ${d.reviews}`).join(', ')}`}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.week} margin={{ top: 4, right: 4, bottom: 0, left: -24 }}>
                <CartesianGrid vertical={false} stroke={colors.border} strokeDasharray="3 3" />
                <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fill: colors.muted, fontSize: 12 }} />
                <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fill: colors.muted, fontSize: 12 }} />
                <Tooltip cursor={{ fill: colors.subtle }} contentStyle={tooltipStyle(colors)} formatter={(v: number) => [v, 'Cards reviewed']} />
                <Bar dataKey="reviews" fill={colors.accent} radius={[6, 6, 0, 0]} maxBarSize={32} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <p className="mt-3 text-xs text-muted">
            {data.totalCards.toLocaleString()} cards in {plural(data.totalDecks, 'deck')} · accuracy {data.acc === null ? '—' : `${data.acc}%`}
          </p>
        </section>
      </div>

      {(published.length > 0 || (sharedRefs?.length ?? 0) > 0) && (
        <div className="grid gap-6 lg:grid-cols-2">
          {published.length > 0 && (
            <section className="min-w-0" aria-labelledby="published-title">
              <SectionTitle>
                <span id="published-title" className="inline-flex items-center gap-1.5">
                  <Globe className="h-4 w-4 text-muted" aria-hidden /> My published decks
                </span>
              </SectionTitle>
              <ul className="panel divide-y divide-border overflow-hidden">
                {published.slice(0, 6).map((d) => (
                  <li key={d.id} className="flex items-center gap-3 px-4 py-3">
                    <DeckGlyph icon={d.icon} color={d.color} size="sm" />
                    <Link to={`/decks/${d.id}`} className="min-w-0 flex-1 py-1">
                      <span className="block truncate text-sm font-medium hover:text-accent">{d.name}</span>
                      <span className="block truncate text-xs text-muted">
                        {d.share!.subject} · {d.share!.publishedAt ? `published ${formatRelative(d.share!.publishedAt)}` : 'not published yet'}
                      </span>
                    </Link>
                    {underReview.has(d.share!.slug) ? (
                      <Badge tone="warning">Under review</Badge>
                    ) : (
                      <Badge tone="accent">
                        {d.share!.visibility === 'public' ? <Globe className="mr-1 h-3 w-3" aria-hidden /> : <Link2 className="mr-1 h-3 w-3" aria-hidden />}
                        {d.share!.visibility === 'public' ? 'Public' : 'Link'}
                      </Badge>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}
          {sharedRefs && sharedRefs.length > 0 && (
            <section className="min-w-0" aria-labelledby="shared-title">
              <SectionTitle
                action={
                  CLOUD_ENABLED ? (
                    <Link to="/explore" className="inline-flex min-h-8 items-center text-xs font-medium text-accent hover:underline coarse:min-h-11 coarse:text-sm">
                      Explore
                    </Link>
                  ) : undefined
                }
              >
                <span id="shared-title" className="inline-flex items-center gap-1.5">
                  <Users className="h-4 w-4 text-muted" aria-hidden /> Shared with me
                </span>
              </SectionTitle>
              <ul className="panel divide-y divide-border overflow-hidden">
                {sharedRefs.slice(0, 6).map((r) => {
                  const saved = r.savedDeckId && data.deckIds.has(r.savedDeckId);
                  return (
                    <li key={r.slug} className="flex items-center gap-3 px-4 py-3">
                      <DeckGlyph icon={r.icon} color={r.color} size="sm" />
                      <Link to={saved ? `/decks/${r.savedDeckId}` : `/deck/${r.slug}`} className="min-w-0 flex-1 py-1">
                        <span className="block truncate text-sm font-medium hover:text-accent">{r.title}</span>
                        <span className="block truncate text-xs text-muted">
                          by {r.authorName} · {plural(r.cardCount, 'card')}
                        </span>
                      </Link>
                      {saved ? <Badge tone="success">Saved</Badge> : <Badge>Viewed {formatRelative(r.openedAt)}</Badge>}
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
        </div>
      )}

      {data.recentSessions.length > 0 && (
        <Disclosure summary="Recent study sessions" icon={<Wand2 className="h-4 w-4" />}>
          <ul className="space-y-3">
            {data.recentSessions.map(({ s, names }) => (
              <li key={s.id} className="min-w-0 text-sm">
                <p className="truncate font-medium">{STUDY_MODE_LABELS[s.mode]}</p>
                <p className="truncate text-xs text-muted">
                  {names.join(', ') || 'Deleted deck'} · {s.total} cards · {s.total ? Math.round((s.correct / Math.max(1, s.correct + s.incorrect)) * 100) : 0}% · {formatDuration(s.durationMs)} · {formatRelative(s.endedAt)}
                </p>
              </li>
            ))}
          </ul>
        </Disclosure>
      )}
    </div>
  );
}
