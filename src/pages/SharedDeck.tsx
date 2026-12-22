import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { BookOpen, Check, Compass, Copy, Flag, Link2, LinkIcon, Lock, RefreshCw, Users, WifiOff } from 'lucide-react';
import { CLOUD_ENABLED } from '@/cloud/config';
import { loadSharedDeck, reportDeck, type PublicDeck } from '@/cloud/sharingService';
import { db } from '@/db/database';
import { isValidSlug, REPORT_REASONS, shareUrl, type ReportReason, type SharedCard } from '@/lib/sharing/shared';
import { findSavedCopies, recordSharedOpen } from '@/lib/sharing/library';
import { cn, plural } from '@/lib/utils';
import { useAuth } from '@/state/auth';
import { useToast } from '@/state/toast';
import type { StudyMode } from '@/types';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Textarea } from '@/components/ui/Field';
import { Badge, EmptyState, Skeleton } from '@/components/ui/misc';
import { DeckGlyph } from '@/components/deck/deckVisuals';
import { MarkdownView } from '@/components/card/MarkdownView';
import { MODE_META } from '@/components/study/modeMeta';
import { exploreErrorMessage, toMeta, useSaveCopy } from './Explore';

type State =
  | { status: 'loading' }
  | { status: 'not-found' }
  | { status: 'error'; message: string }
  | { status: 'ok'; deck: PublicDeck; cards: SharedCard[] };

/** Study modes available without saving a copy (no personal scheduling). */
export const PREVIEW_MODES: StudyMode[] = ['classic', 'written', 'choice', 'match', 'exam'];

const COLLAPSED_COUNT = 30;

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Fallback for browsers without the async clipboard API (or without permission).
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    ta.remove();
    return ok;
  }
}

export function SharedDeckPage() {
  const { slug = '' } = useParams();
  const [state, setState] = useState<State>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const recorded = useRef(false);

  useEffect(() => {
    if (!CLOUD_ENABLED) return;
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
        setState({ status: 'ok', deck: r.deck, cards: r.cards });
        if (!recorded.current) {
          recorded.current = true;
          void recordSharedOpen(toMeta(r.deck)).catch(() => undefined);
        }
      })
      .catch((e) => !cancelled && setState({ status: 'error', message: exploreErrorMessage(e) }));
    return () => {
      cancelled = true;
    };
  }, [slug, attempt]);

  const backLink = (
    <Link to="/explore" className="inline-flex h-10 items-center rounded-lg border border-border bg-surface px-4 text-sm font-medium hover:bg-subtle coarse:h-11">
      Browse the library
    </Link>
  );

  if (!CLOUD_ENABLED) {
    return (
      <EmptyState
        icon={<LinkIcon className="h-5 w-5" />}
        title="Shared decks need the online version"
        description="This copy of Foundy Flashcards runs only on your device, so it can't open shared links. Open the link in the online version of Foundy Flashcards instead."
      />
    );
  }

  if (state.status === 'loading') {
    return (
      <div className="space-y-5" aria-busy="true" aria-label="Loading shared deck">
        <div className="flex items-center gap-3">
          <Skeleton className="h-12 w-12" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-6 w-64" />
            <Skeleton className="h-4 w-40" />
          </div>
        </div>
        <Skeleton className="h-24" />
        <Skeleton className="h-64" />
      </div>
    );
  }

  if (state.status === 'not-found') {
    return <EmptyState icon={<Lock className="h-5 w-5" />} title="This link doesn't work" description="The deck may be private or removed. Ask the person who shared it for a new link." action={backLink} />;
  }

  if (state.status === 'error') {
    return (
      <EmptyState
        icon={<WifiOff className="h-5 w-5" />}
        title="Couldn't open this deck"
        description={state.message}
        action={
          <>
            <Button icon={<RefreshCw className="h-4 w-4" />} onClick={() => setAttempt((a) => a + 1)}>
              Retry
            </Button>
            {backLink}
          </>
        }
      />
    );
  }

  return <SharedDeckView deck={state.deck} cards={state.cards} />;
}

function SharedDeckView({ deck, cards }: { deck: PublicDeck; cards: SharedCard[] }) {
  const navigate = useNavigate();
  const toast = useToast();
  const { user, status: authStatus } = useAuth();
  const { save, saving } = useSaveCopy();
  const [showAll, setShowAll] = useState(false);
  const [copied, setCopied] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const isOwner = authStatus === 'signedIn' && user?.uid === deck.ownerUid;

  const savedCopies = useLiveQuery(() => findSavedCopies(deck.slug), [deck.slug]);
  const original = useLiveQuery(async () => (isOwner ? (await db.decks.filter((d) => d.share?.slug === deck.slug).first()) ?? null : null), [deck.slug, isOwner]);

  const visible = showAll ? cards : cards.slice(0, COLLAPSED_COUNT);

  const onCopy = async () => {
    const ok = await copyText(shareUrl(deck.slug));
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } else toast.error('Could not copy the link', shareUrl(deck.slug));
  };

  const onSave = async () => {
    const id = await save(deck, cards);
    if (id) navigate(`/decks/${id}`);
  };

  return (
    <div className="space-y-6">
      <header className="space-y-4">
        <Link to="/explore" className="inline-flex min-h-8 items-center gap-1 text-xs font-medium text-muted hover:text-fg coarse:min-h-11">
          <Compass className="h-3.5 w-3.5" aria-hidden /> Explore
        </Link>
        <div className="flex items-start gap-3 sm:gap-4">
          <DeckGlyph icon={deck.icon} color={deck.color} size="lg" />
          <div className="min-w-0 flex-1">
            <h1 className="text-xl font-semibold leading-tight sm:text-2xl">{deck.title}</h1>
            <p className="mt-1 text-sm text-muted">
              by <span className="font-medium text-fg">{deck.authorName}</span> · {deck.subject} · {plural(deck.cardCount, 'card')}
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <Badge tone={deck.visibility === 'public' ? 'accent' : 'neutral'}>
                <span className="inline-flex items-center gap-1">
                  {deck.visibility === 'public' ? <Users className="h-3 w-3" aria-hidden /> : deck.visibility === 'unlisted' ? <Link2 className="h-3 w-3" aria-hidden /> : <Lock className="h-3 w-3" aria-hidden />}
                  {deck.visibility === 'public' ? 'Public' : deck.visibility === 'unlisted' ? 'Unlisted' : 'Private: only you can open this'}
                </span>
              </Badge>
              {deck.tags.map((t) => (
                <Link key={t} to={`/explore?tag=${encodeURIComponent(t)}`} className="inline-flex min-h-6 items-center rounded-full bg-subtle px-2 text-xs text-muted hover:text-accent coarse:min-h-9">
                  #{t}
                </Link>
              ))}
            </div>
          </div>
        </div>
        {deck.description && <p className="max-w-2xl whitespace-pre-line text-sm text-muted">{deck.description}</p>}
      </header>

      {isOwner && (
        <div className="flex flex-col gap-2 rounded-xl border border-accent/30 bg-accent-soft px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between">
          <p>
            <span className="font-medium">You own this deck.</span> This is the shared copy; edit the original and publish again to update it.
          </p>
          {original && (
            <Link to={`/decks/${original.id}`} className="shrink-0 font-medium text-accent hover:underline">
              Open your original
            </Link>
          )}
        </div>
      )}

      <section className="panel space-y-4 p-4 sm:p-5" aria-labelledby="study-title">
        <div>
          <h2 id="study-title" className="text-sm font-semibold">
            Study this deck
          </h2>
          <p className="mt-0.5 text-xs text-muted">Practise right away — nothing is saved. Save a copy to use spaced repetition and track your progress.</p>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          {PREVIEW_MODES.map((m) => {
            const meta = MODE_META[m];
            return (
              <button
                key={m}
                type="button"
                disabled={!cards.length}
                onClick={() => navigate(`/deck/${deck.slug}/study?mode=${m}`)}
                className="flex min-h-11 flex-col items-start gap-1 rounded-lg border border-border bg-surface p-3 text-left text-sm transition-colors hover:border-accent/40 hover:bg-subtle/60 disabled:opacity-50"
              >
                <meta.icon className="h-4 w-4 text-accent" aria-hidden />
                <span className="font-medium">{meta.label}</span>
              </button>
            );
          })}
        </div>
        <div className="flex flex-col gap-2 border-t border-border pt-4 sm:flex-row sm:flex-wrap">
          {savedCopies && savedCopies.length > 0 ? (
            <>
              <Button icon={<BookOpen className="h-4 w-4" />} onClick={() => navigate(`/decks/${savedCopies[0].id}`)}>
                Open your copy
              </Button>
              <Button variant="outline" icon={<Copy className="h-4 w-4" />} loading={saving === deck.slug} onClick={onSave}>
                Save another copy
              </Button>
            </>
          ) : (
            <Button icon={<Copy className="h-4 w-4" />} loading={saving === deck.slug} onClick={onSave} disabled={!cards.length}>
              Save a copy
            </Button>
          )}
          <Button variant="outline" icon={copied ? <Check className="h-4 w-4" /> : <LinkIcon className="h-4 w-4" />} onClick={onCopy}>
            {copied ? 'Link copied' : 'Copy link'}
          </Button>
          {!isOwner && (
            <Button variant="ghost" icon={<Flag className="h-4 w-4" />} onClick={() => setReportOpen(true)} className="sm:ml-auto">
              Report
            </Button>
          )}
        </div>
      </section>

      <section aria-labelledby="cards-title">
        <h2 id="cards-title" className="mb-3 text-sm font-semibold">
          {plural(cards.length, 'card')}
        </h2>
        {cards.length === 0 ? (
          <EmptyState icon={<BookOpen className="h-5 w-5" />} title="No cards yet" description="The author hasn't added any cards to this deck." />
        ) : (
          <ol className="panel divide-y divide-border overflow-hidden">
            {visible.map((c, i) => (
              <li key={c.id} className="grid gap-3 p-4 sm:grid-cols-2 sm:gap-6">
                <div className="min-w-0">
                  <p className="mb-1 text-[11px] font-medium uppercase tracking-wide text-muted">
                    {i + 1}. Question
                  </p>
                  <MarkdownView source={c.question} image={c.questionImage} className="text-sm" />
                  {c.hint && <p className="mt-1 text-xs text-muted">Hint: {c.hint}</p>}
                </div>
                <div className="min-w-0">
                  <p className="mb-1 text-[11px] font-medium uppercase tracking-wide text-muted">Answer</p>
                  <MarkdownView source={c.answer} image={c.answerImage} className="text-sm" />
                  {c.explanation && <MarkdownView source={c.explanation} className="mt-2 text-xs text-muted" />}
                </div>
              </li>
            ))}
          </ol>
        )}
        {cards.length > COLLAPSED_COUNT && (
          <div className="mt-3 flex justify-center">
            <Button variant="outline" onClick={() => setShowAll((s) => !s)}>
              {showAll ? 'Show fewer' : `Show all ${cards.length} cards`}
            </Button>
          </div>
        )}
      </section>

      <ReportDialog open={reportOpen} onClose={() => setReportOpen(false)} deck={deck} />
    </div>
  );
}

function ReportDialog({ open, onClose, deck }: { open: boolean; onClose: () => void; deck: PublicDeck }) {
  const { user, status, signIn, signingIn } = useAuth();
  const toast = useToast();
  const [reason, setReason] = useState<ReportReason>('inappropriate');
  const [details, setDetails] = useState('');
  const [sending, setSending] = useState(false);
  const signedIn = status === 'signedIn' && !!user;

  const submit = async () => {
    if (!user) return;
    setSending(true);
    try {
      await reportDeck(deck, user.uid, reason, details.trim());
      toast.success('Report sent', 'Thank you. A moderator will look at this deck.');
      setDetails('');
      onClose();
    } catch (e) {
      toast.error('Report not sent', e instanceof Error ? e.message : undefined);
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="sm"
      title="Report this deck"
      description={signedIn ? 'Tell us what is wrong. Reports are private; the author does not see who reported.' : 'Sign in with Google to report a deck. This helps prevent abuse of reports.'}
      footer={
        signedIn ? (
          <>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="danger" loading={sending} onClick={submit}>
              Send report
            </Button>
          </>
        ) : (
          <>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button loading={signingIn} onClick={signIn}>
              Sign in
            </Button>
          </>
        )
      }
    >
      {signedIn && (
        <div className="space-y-4">
          <fieldset className="space-y-1">
            <legend className="field-label">Reason</legend>
            {REPORT_REASONS.map((r) => (
              <label key={r.value} className={cn('flex min-h-10 cursor-pointer items-center gap-3 rounded-lg px-2 text-sm hover:bg-subtle coarse:min-h-11', reason === r.value && 'bg-subtle')}>
                <input type="radio" name="report-reason" value={r.value} checked={reason === r.value} onChange={() => setReason(r.value)} className="h-4 w-4 accent-[rgb(var(--accent))]" />
                {r.label}
              </label>
            ))}
          </fieldset>
          <Textarea label="Details (optional)" value={details} maxLength={500} rows={3} onChange={(e) => setDetails(e.target.value)} hint={`${details.length}/500`} />
        </div>
      )}
    </Dialog>
  );
}
