import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import type { DocumentData, QueryDocumentSnapshot } from 'firebase/firestore';
import { Compass, Copy, ExternalLink, RefreshCw, Search, Sparkles, Tag, WifiOff, X } from 'lucide-react';
import { CLOUD_ENABLED } from '@/cloud/config';
import { exploreDecks, loadSharedDeck, type PublicDeck } from '@/cloud/sharingService';
import { matchesSearch, SUBJECTS, type SharedCard } from '@/lib/sharing/shared';
import { saveSharedCopy } from '@/lib/sharing/library';
import { cn, plural } from '@/lib/utils';
import { useToast } from '@/state/toast';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Badge, EmptyState, PageHeader, SectionTitle, Skeleton } from '@/components/ui/misc';
import { DeckGlyph } from '@/components/deck/deckVisuals';
import { MarkdownView } from '@/components/card/MarkdownView';

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = window.setTimeout(() => setV(value), ms);
    return () => window.clearTimeout(t);
  }, [value, ms]);
  return v;
}

/** Friendly text for an Explore query failure. */
export function exploreErrorMessage(e: unknown): string {
  const code = (e as { code?: string })?.code ?? '';
  const msg = e instanceof Error ? e.message : '';
  if (code === 'failed-precondition' || /index/i.test(msg)) {
    return 'This search needs a database index that is still being built. Try again in a few minutes, or search without a filter.';
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 'You are offline. The public library needs an internet connection.';
  if (code === 'unavailable') return 'The library could not be reached. Check your connection and try again.';
  return 'Something went wrong loading the library. Please try again.';
}

export function toMeta(d: PublicDeck) {
  return { slug: d.slug, title: d.title, description: d.description, authorName: d.authorName, color: d.color, icon: d.icon, tags: d.tags, cardCount: d.cardCount };
}

/** Save a full personal copy of a public deck and show a toast linking to it. */
export function useSaveCopy() {
  const toast = useToast();
  const navigate = useNavigate();
  const [saving, setSaving] = useState<string | null>(null);
  const save = useCallback(
    async (deck: PublicDeck, cards?: SharedCard[]) => {
      setSaving(deck.slug);
      try {
        let all = cards;
        if (!all) {
          const res = await loadSharedDeck(deck.slug);
          if (res.status !== 'ok') throw new Error('This deck is no longer available.');
          all = res.cards;
        }
        const id = await saveSharedCopy(toMeta(deck), all);
        toast.success('Saved to your decks', `“${deck.title}” is now in your library with its own progress.`, { label: 'Open', onClick: () => navigate(`/decks/${id}`) });
        return id;
      } catch (e) {
        toast.error('Could not save a copy', e instanceof Error ? e.message : undefined);
        return null;
      } finally {
        setSaving(null);
      }
    },
    [toast, navigate],
  );
  return { save, saving };
}

function DeckTile({ deck, onOpen, onTag }: { deck: PublicDeck; onOpen: () => void; onTag: (t: string) => void }) {
  return (
    <li className="panel group flex flex-col overflow-hidden transition-colors hover:border-accent/40">
      <button type="button" onClick={onOpen} className="flex flex-1 flex-col gap-3 p-4 text-left" aria-label={`Preview ${deck.title}`}>
        <div className="flex items-start gap-3">
          <DeckGlyph icon={deck.icon} color={deck.color} />
          <div className="min-w-0 flex-1">
            <p className="line-clamp-2 text-[15px] font-semibold leading-snug group-hover:text-accent">{deck.title}</p>
            <p className="mt-0.5 truncate text-xs text-muted">
              {deck.subject} · {plural(deck.cardCount, 'card')}
            </p>
          </div>
        </div>
        {deck.description ? <p className="line-clamp-2 text-sm text-muted">{deck.description}</p> : <p className="text-sm italic text-muted/70">No description</p>}
        <p className="mt-auto truncate text-xs text-muted">by {deck.authorName}</p>
      </button>
      {deck.tags.length > 0 && (
        <div className="flex flex-wrap gap-1.5 border-t border-border px-4 py-2.5">
          {deck.tags.slice(0, 4).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => onTag(t)}
              className="inline-flex min-h-7 items-center gap-1 rounded-full bg-subtle px-2.5 text-xs text-muted hover:bg-accent-soft hover:text-accent coarse:min-h-9"
            >
              <Tag className="h-3 w-3" aria-hidden />
              {t}
            </button>
          ))}
        </div>
      )}
    </li>
  );
}

function GridSkeleton({ count = 6 }: { count?: number }) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true" aria-label="Loading decks">
      {Array.from({ length: count }, (_, i) => (
        <Skeleton key={i} className="h-44" />
      ))}
    </div>
  );
}

function PreviewDialog({ deck, onClose }: { deck: PublicDeck | null; onClose: () => void }) {
  const navigate = useNavigate();
  const { save, saving } = useSaveCopy();
  const [state, setState] = useState<{ status: 'loading' } | { status: 'error'; message: string } | { status: 'ok'; cards: SharedCard[] }>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!deck) return;
    let cancelled = false;
    setState({ status: 'loading' });
    loadSharedDeck(deck.slug, { cardsLimit: 10 })
      .then((r) => {
        if (cancelled) return;
        if (r.status === 'ok') setState({ status: 'ok', cards: r.cards });
        else setState({ status: 'error', message: 'This deck is no longer available.' });
      })
      .catch((e) => !cancelled && setState({ status: 'error', message: exploreErrorMessage(e) }));
    return () => {
      cancelled = true;
    };
  }, [deck, attempt]);

  return (
    <Dialog
      open={!!deck}
      onClose={onClose}
      size="lg"
      title={deck?.title ?? ''}
      description={deck ? `${deck.subject} · ${plural(deck.cardCount, 'card')} · by ${deck.authorName}` : undefined}
      footer={
        deck && (
          <>
            <Button variant="outline" icon={<ExternalLink className="h-4 w-4" />} onClick={() => navigate(`/deck/${deck.slug}`)}>
              Open deck
            </Button>
            <Button icon={<Copy className="h-4 w-4" />} loading={saving === deck.slug} onClick={async () => (await save(deck)) && onClose()}>
              Save a copy
            </Button>
          </>
        )
      }
    >
      {deck?.description && <p className="mb-4 text-sm text-muted">{deck.description}</p>}
      {state.status === 'loading' && (
        <div className="space-y-2" aria-busy="true">
          <Skeleton className="h-16" />
          <Skeleton className="h-16" />
          <Skeleton className="h-16" />
        </div>
      )}
      {state.status === 'error' && (
        <div className="rounded-lg bg-subtle p-4 text-sm">
          <p>{state.message}</p>
          <Button size="sm" variant="ghost" className="mt-2" icon={<RefreshCw className="h-4 w-4" />} onClick={() => setAttempt((a) => a + 1)}>
            Retry
          </Button>
        </div>
      )}
      {state.status === 'ok' && (
        <>
          <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted">
            {state.cards.length < (deck?.cardCount ?? 0) ? `First ${state.cards.length} of ${deck?.cardCount} cards` : 'All cards'}
          </p>
          <ol className="divide-y divide-border rounded-xl border border-border">
            {state.cards.map((c, i) => (
              <li key={c.id} className="grid gap-2 p-3 sm:grid-cols-2 sm:gap-4">
                <div className="min-w-0">
                  <span className="text-[11px] font-medium text-muted">{i + 1}. Question</span>
                  <MarkdownView source={c.question} image={c.questionImage} className="text-sm" />
                </div>
                <div className="min-w-0">
                  <span className="text-[11px] font-medium text-muted">Answer</span>
                  <MarkdownView source={c.answer} image={c.answerImage} className="text-sm" />
                </div>
              </li>
            ))}
          </ol>
        </>
      )}
    </Dialog>
  );
}

export function ExplorePage() {
  const [params, setParams] = useSearchParams();
  const tag = params.get('tag') ?? '';
  const subject = params.get('subject') ?? '';
  const [searchInput, setSearchInput] = useState(params.get('q') ?? '');
  const search = useDebounced(searchInput.trim(), 350);

  const [featured, setFeatured] = useState<PublicDeck[]>([]);
  const [decks, setDecks] = useState<PublicDeck[] | null>(null);
  const [next, setNext] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [preview, setPreview] = useState<PublicDeck | null>(null);
  const requestId = useRef(0);

  const setParam = (key: string, value: string) => {
    const p = new URLSearchParams(params);
    if (value) p.set(key, value);
    else p.delete(key);
    setParams(p, { replace: true });
  };

  useEffect(() => {
    const p = new URLSearchParams(params);
    if (search) p.set('q', search);
    else p.delete('q');
    if (p.toString() !== params.toString()) setParams(p, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const filterLocal = useCallback(
    (list: PublicDeck[]) =>
      list.filter((d) => (!search || matchesSearch(d, search)) && (!tag || !search || d.tags.includes(tag))),
    [search, tag],
  );

  useEffect(() => {
    if (!CLOUD_ENABLED) return;
    exploreDecks({ featured: true, pageSize: 6 })
      .then((r) => setFeatured(r.decks))
      .catch(() => setFeatured([]));
  }, [attempt]);

  useEffect(() => {
    if (!CLOUD_ENABLED) return;
    const id = ++requestId.current;
    setDecks(null);
    setError(null);
    setMoreError(null);
    exploreDecks({ search: search || undefined, subject: subject || undefined, tag: tag || undefined })
      .then((r) => {
        if (id !== requestId.current) return;
        setDecks(filterLocal(r.decks));
        setNext(r.next);
      })
      .catch((e) => id === requestId.current && setError(exploreErrorMessage(e)));
  }, [search, subject, tag, attempt, filterLocal]);

  const loadMore = async () => {
    if (!next) return;
    setLoadingMore(true);
    setMoreError(null);
    const id = requestId.current;
    try {
      const r = await exploreDecks({ search: search || undefined, subject: subject || undefined, tag: tag || undefined }, next);
      if (id !== requestId.current) return; // the filters changed while loading
      setDecks((d) => [...(d ?? []), ...filterLocal(r.decks)]);
      setNext(r.next);
    } catch (e) {
      if (id === requestId.current) setMoreError(exploreErrorMessage(e));
    } finally {
      setLoadingMore(false);
    }
  };

  if (!CLOUD_ENABLED) {
    return (
      <div className="space-y-6">
        <PageHeader title="Explore" description="Discover flashcard decks shared by other students." />
        <EmptyState
          icon={<Compass className="h-5 w-5" />}
          title="The public library needs the online version"
          description="This copy of Foundy Flashcards runs entirely on your device, so shared decks aren't available here. Your own decks and study modes work as usual."
          action={
            <Link to="/decks" className="inline-flex h-10 items-center rounded-lg bg-accent px-4 text-sm font-medium text-accent-fg hover:bg-accent-strong coarse:h-11">
              Go to my decks
            </Link>
          }
        />
      </div>
    );
  }

  const filtering = !!(search || subject || tag);

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Community library" title="Explore" description="Find decks shared by other students. Preview them, study them, or save your own copy." />

      <div className="space-y-3">
        <label className="relative block">
          <span className="sr-only">Search decks</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
          <input
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search by deck name, subject or tag"
            className="input-base pl-9"
            autoComplete="off"
          />
        </label>
        <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0" role="group" aria-label="Filter by subject">
          <SubjectChip active={!subject} onClick={() => setParam('subject', '')}>
            All subjects
          </SubjectChip>
          {SUBJECTS.map((s) => (
            <SubjectChip key={s} active={subject === s} onClick={() => setParam('subject', subject === s ? '' : s)}>
              {s}
            </SubjectChip>
          ))}
        </div>
        {tag && (
          <div className="flex items-center gap-2 text-sm">
            <span className="text-muted">Tag:</span>
            <Badge tone="accent">#{tag}</Badge>
            <button type="button" onClick={() => setParam('tag', '')} className="inline-flex min-h-8 items-center gap-1 rounded-lg px-2 text-xs text-muted hover:bg-subtle hover:text-fg coarse:min-h-11">
              <X className="h-3.5 w-3.5" aria-hidden /> Clear
            </button>
          </div>
        )}
      </div>

      {!filtering && featured.length > 0 && (
        <section aria-labelledby="featured-title">
          <SectionTitle>
            <span id="featured-title" className="inline-flex items-center gap-1.5">
              <Sparkles className="h-4 w-4 text-accent" aria-hidden /> Featured
            </span>
          </SectionTitle>
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {featured.map((d) => (
              <DeckTile key={d.slug} deck={d} onOpen={() => setPreview(d)} onTag={(t) => setParam('tag', t)} />
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="recent-title" aria-busy={decks === null && !error}>
        <SectionTitle>
          <span id="recent-title">{filtering ? 'Results' : 'Recently published'}</span>
        </SectionTitle>
        {error ? (
          <EmptyState
            icon={<WifiOff className="h-5 w-5" />}
            title="Couldn't load the library"
            description={error}
            action={
              <Button icon={<RefreshCw className="h-4 w-4" />} onClick={() => setAttempt((a) => a + 1)}>
                Retry
              </Button>
            }
          />
        ) : decks === null ? (
          <GridSkeleton />
        ) : decks.length === 0 && !next ? (
          <EmptyState
            icon={<Search className="h-5 w-5" />}
            title={filtering ? 'No decks match' : 'No public decks yet'}
            description={filtering ? 'Try other words, or remove a filter.' : 'Be the first: open one of your decks and press Share.'}
          />
        ) : (
          <>
            <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {decks.map((d) => (
                <DeckTile key={d.slug} deck={d} onOpen={() => setPreview(d)} onTag={(t) => setParam('tag', t)} />
              ))}
            </ul>
            {next && (
              <div className="mt-5 flex flex-col items-center gap-2 text-center">
                {!decks.length && <p className="text-sm text-muted">No matches in this batch yet. Load more to keep looking.</p>}
                {moreError && (
                  <p className="text-sm text-danger" role="alert">
                    {moreError}
                  </p>
                )}
                <Button variant="outline" loading={loadingMore} onClick={loadMore}>
                  {moreError ? 'Try again' : 'Load more'}
                </Button>
              </div>
            )}
          </>
        )}
      </section>

      <PreviewDialog deck={preview} onClose={() => setPreview(null)} />
    </div>
  );
}

function SubjectChip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'inline-flex min-h-8 shrink-0 items-center whitespace-nowrap rounded-full border px-3 text-xs font-medium transition-colors coarse:min-h-11 coarse:text-sm',
        active ? 'border-accent bg-accent-soft text-accent' : 'border-border bg-surface text-muted hover:border-accent/40 hover:text-fg',
      )}
    >
      {children}
    </button>
  );
}
