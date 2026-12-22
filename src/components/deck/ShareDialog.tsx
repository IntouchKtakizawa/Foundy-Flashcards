import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Check, Copy, Globe, Link2, Lock, Share2, Trash2 } from 'lucide-react';
import { useAuth } from '@/state/auth';
import { useToast } from '@/state/toast';
import { db } from '@/db/database';
import { STORAGE_ENABLED } from '@/cloud/config';
import { SUBJECTS, VISIBILITY_LABELS, checkPublishable, sharingSteps, shareUrl } from '@/lib/sharing/shared';
import { cn, formatRelative } from '@/lib/utils';
import type { Deck, DeckShare, Flashcard, ShareVisibility } from '@/types';
import { Button } from '@/components/ui/Button';
import { Select } from '@/components/ui/Field';
import { ConfirmDialog, Dialog } from '@/components/ui/Dialog';

interface Props {
  open: boolean;
  onClose: () => void;
  deck: Deck;
  cards: Flashcard[];
}

const VIS_ICONS: Record<ShareVisibility, typeof Lock> = { private: Lock, unlisted: Link2, public: Globe };
const VIS_ORDER: ShareVisibility[] = ['private', 'unlisted', 'public'];

/** Best guess of a subject from the deck's tags and name. */
function guessSubject(deck: Deck): string {
  const hay = `${deck.name} ${deck.tags.join(' ')}`.toLowerCase();
  const hit = SUBJECTS.find((s) => s !== 'Other' && s.toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 3).some((w) => hay.includes(w)));
  return hit ?? 'Other';
}

function useOnline() {
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

/** Writes only the sharing settings: a new link must not make the deck look edited since publishing. */
async function saveShare(deckId: string, share: DeckShare | null): Promise<void> {
  await db.decks.update(deckId, { share });
}

/**
 * Share a deck: choose who can open it, then copy the link.
 * Publishing copies card content only; study progress always stays private.
 */
export function ShareDialog({ open, onClose, deck, cards }: Props) {
  const { cloudEnabled, status, user, profile, signIn, signingIn } = useAuth();
  const toast = useToast();
  const online = useOnline();
  const share = deck.share ?? null;
  const [visibility, setVisibility] = useState<ShareVisibility>(share?.visibility ?? 'unlisted');
  const [subject, setSubject] = useState<string>(share?.subject ?? guessSubject(deck));
  const [busy, setBusy] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const linkRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setVisibility(deck.share?.visibility ?? 'unlisted');
    setSubject(deck.share?.subject ?? guessSubject(deck));
    setCopied(false);
    // Reset only when the dialog opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const url = share ? shareUrl(share.slug) : null;
  const check = useMemo(() => checkPublishable({ title: deck.name, description: deck.description, tags: deck.tags, cards }, visibility), [deck, cards, visibility]);
  const contentChanged = !share?.publishedAt || deck.updatedAt > share.publishedAt || cards.some((c) => c.updatedAt > (share.publishedAt ?? 0));
  // Deleting a card leaves no timestamp behind, so republishing a shared deck is always allowed.
  const unchanged = visibility === 'private' && share?.visibility === 'private';
  const localImagesOnly = !STORAGE_ENABLED && cards.some((c) => c.questionImage?.startsWith('data:') || c.answerImage?.startsWith('data:'));

  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    try {
      await fn();
    } catch (e) {
      toast.error('Sharing failed', e instanceof Error ? e.message : 'Please try again.');
    } finally {
      setBusy(null);
    }
  };

  const save = () =>
    run('Saving…', async () => {
      if (!user) return;
      const svc = await import('@/cloud/sharingService');
      let next = share;
      for (const step of sharingSteps(share?.visibility ?? null, visibility)) {
        if (step === 'setVisibility') {
          await svc.setVisibility(share!.slug, visibility);
          next = { ...share!, visibility };
        } else {
          // Never fall back to the Google account name: the author chose a public one.
          const authorName =
            profile?.publicName ||
            (await import('@/cloud/authService')
              .then((a) => a.ensureProfile(user))
              .then((p) => p.publicName)
              .catch(() => {
                throw new Error('Your public name could not be loaded, so nothing was published. Check your connection and try again.');
              }));
          next = await svc.publishDeck({ uid: user.uid, authorName, deck, cards, visibility, subject, onProgress: (m) => setBusy(m) });
        }
        await saveShare(deck.id, next);
      }
      toast.success(share ? 'Sharing updated' : 'Link created', visibility === 'private' ? 'Only you can open it.' : 'Copy the link and send it to your classmates.');
    });

  const stopSharing = () =>
    run('Stopping…', async () => {
      if (!share) return;
      const svc = await import('@/cloud/sharingService');
      await svc.setVisibility(share.slug, 'private');
      await saveShare(deck.id, { ...share, visibility: 'private' });
      setVisibility('private');
      toast.success('Sharing stopped', 'The link no longer works for other people.');
    });

  const deleteCopy = () =>
    run('Deleting…', async () => {
      if (!share) return;
      const svc = await import('@/cloud/sharingService');
      await svc.deleteSharedDeck(share.slug);
      await saveShare(deck.id, null);
      setConfirmDelete(false);
      toast.success('Shared copy deleted', 'Your own deck is unchanged.');
    });

  const copy = async () => {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      linkRef.current?.focus();
      linkRef.current?.select();
      toast.info('Press Ctrl+C (or ⌘C) to copy the selected link');
    }
  };

  const nativeShare = async () => {
    if (!url) return;
    try {
      await navigator.share({ title: deck.name, text: `Study "${deck.name}" on Foundy Flashcards`, url });
    } catch {
      /* cancelled */
    }
  };

  let body: React.ReactNode;
  let footer: React.ReactNode = (
    <Button variant="outline" onClick={onClose}>
      Close
    </Button>
  );

  if (!cloudEnabled) {
    body = (
      <p className="text-sm text-muted">
        Sharing links need the online version of Foundy Flashcards with an account. You can still share this deck as a file: open the deck menu and choose <span className="font-medium text-fg">Export deck</span>, then send the file to a classmate.
      </p>
    );
  } else if (status !== 'signedIn' || !user) {
    body = (
      <div className="space-y-3 text-sm text-muted">
        <p>Sign in with your Google account to create a link to this deck. Your flashcards stay usable on this device while signed out.</p>
        <Button loading={signingIn || status === 'loading'} onClick={signIn}>
          Sign in with Google
        </Button>
      </div>
    );
  } else {
    body = (
      <div className="space-y-5">
        {url && (
          <div>
            <label htmlFor="share-link" className="field-label">
              Link {share?.visibility === 'private' && <span className="font-normal text-muted">(only works for you while private)</span>}
            </label>
            <div className="flex gap-2">
              <input id="share-link" ref={linkRef} readOnly value={url} className="input-base min-w-0 flex-1 font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
              <Button variant="outline" icon={copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />} onClick={copy} aria-live="polite">
                {copied ? 'Copied' : 'Copy'}
              </Button>
              {typeof navigator !== 'undefined' && 'share' in navigator && (
                <Button variant="outline" size="icon" aria-label="Share with another app" onClick={nativeShare}>
                  <Share2 className="h-4 w-4" />
                </Button>
              )}
            </div>
          </div>
        )}

        <fieldset>
          <legend className="field-label">Who can open it</legend>
          <div className="grid gap-2">
            {VIS_ORDER.map((v) => {
              const Icon = VIS_ICONS[v];
              const active = visibility === v;
              return (
                <label
                  key={v}
                  className={cn(
                    'flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors focus-within:ring-2 focus-within:ring-accent coarse:min-h-11',
                    active ? 'border-accent bg-accent-soft' : 'border-border bg-surface hover:bg-subtle',
                  )}
                >
                  <input type="radio" name="share-visibility" value={v} checked={active} onChange={() => setVisibility(v)} className="sr-only" />
                  <Icon className={cn('mt-0.5 h-4 w-4 shrink-0', active ? 'text-accent' : 'text-muted')} aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-medium">{VISIBILITY_LABELS[v].label}</span>
                    <span className="block text-xs text-muted">{VISIBILITY_LABELS[v].description}</span>
                  </span>
                  <Check className={cn('mt-0.5 h-4 w-4 shrink-0 text-accent', !active && 'invisible')} aria-hidden />
                </label>
              );
            })}
          </div>
        </fieldset>

        <Select label="Subject" value={subject} onChange={(e) => setSubject(e.target.value)} hint="Helps students find it in Explore.">
          {SUBJECTS.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </Select>

        {share?.publishedAt && contentChanged && (
          <p className="flex items-start gap-2 rounded-lg bg-warning/10 px-3 py-2 text-xs text-warning">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
            The deck changed after it was last published ({formatRelative(share.publishedAt)}). {visibility === 'private' ? 'Share it again to update the copy.' : 'Save to update the shared copy.'}
          </p>
        )}
        {check.errors.length > 0 && (
          <ul className="space-y-1 rounded-lg bg-danger/10 px-3 py-2 text-xs text-danger" role="alert">
            {check.errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        )}
        {check.warnings.length > 0 && (
          <ul className="space-y-1 rounded-lg bg-subtle px-3 py-2 text-xs text-muted">
            {check.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        )}

        <div className="space-y-1 text-xs text-muted">
          <p>People who open the link can view, study and save their own copy. They can’t change your deck, and your study progress is never shared.</p>
          <p>
            Shown as made by <span className="font-medium text-fg">{profile?.publicName ?? 'your public name'}</span>. Change it in{' '}
            <Link to="/settings#account" onClick={onClose} className="text-accent hover:underline">
              Settings → Account
            </Link>
            .
          </p>
          {localImagesOnly && <p>Images stay on this device and are not included in the shared copy.</p>}
          {!online && <p className="font-medium text-warning">You’re offline. Connect to the internet to change sharing.</p>}
        </div>

        {share && share.visibility !== 'private' && (
          <div className="flex flex-wrap gap-2 border-t border-border pt-4">
            <Button size="sm" variant="ghost" icon={<Lock className="h-4 w-4" />} disabled={!online || !!busy} onClick={stopSharing}>
              Stop sharing
            </Button>
          </div>
        )}
        {share && (
          <div className={cn('flex flex-wrap gap-2', share.visibility === 'private' && 'border-t border-border pt-4')}>
            <Button size="sm" variant="ghost" className="text-danger hover:text-danger" icon={<Trash2 className="h-4 w-4" />} disabled={!online || !!busy} onClick={() => setConfirmDelete(true)}>
              Delete shared copy
            </Button>
          </div>
        )}
      </div>
    );
    footer = (
      <>
        <Button variant="outline" onClick={onClose}>
          Close
        </Button>
        <Button loading={!!busy} disabled={!online || !!busy || check.errors.length > 0 || unchanged} onClick={save}>
          {busy ?? (!share ? 'Create link' : visibility === 'private' ? 'Save' : 'Save & update shared copy')}
        </Button>
      </>
    );
  }

  return (
    <>
      <Dialog open={open} onClose={onClose} title={`Share “${deck.name}”`} description="Choose who can open it, then copy the link." footer={footer} size="md">
        {body}
      </Dialog>
      <ConfirmDialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        onConfirm={deleteCopy}
        destructive
        loading={busy === 'Deleting…'}
        title="Delete the shared copy?"
        confirmLabel="Delete shared copy"
        description="The link stops working and the deck is removed from Explore. Copies other students already saved are theirs and are not affected. Your own deck stays exactly as it is."
      />
    </>
  );
}
