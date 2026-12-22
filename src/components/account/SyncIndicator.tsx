import { useState } from 'react';
import { AlertCircle, CheckCircle2, CloudOff, Loader2, RefreshCw, UploadCloud } from 'lucide-react';
import { useSync } from '@/state/sync';
import { useAuth } from '@/state/auth';
import { cn, formatRelative, plural } from '@/lib/utils';
import type { SyncStatus } from '@/sync/types';
import { Button } from '@/components/ui/Button';

export interface SyncView {
  tone: 'ok' | 'busy' | 'warn' | 'error' | 'muted';
  label: string;
  detail: string;
  icon: typeof CheckCircle2;
}

/** One human description of the sync state, shared by every place that shows it. */
export function describeSync(s: SyncStatus, online = typeof navigator === 'undefined' || navigator.onLine !== false): SyncView {
  if (s.phase === 'disabled') return { tone: 'muted', label: 'On this device only', detail: 'Sign in to back up and sync your flashcards.', icon: CloudOff };
  if (!online || s.phase === 'offline')
    return {
      tone: 'warn',
      label: 'Offline',
      detail: s.initialLoad
        ? 'Your library has not finished downloading. Connect to the internet to get the rest.'
        : s.pending ? `${plural(s.pending, 'change')} saved on this device. They will sync when you are back online.` : 'Everything is saved on this device. Changes sync when you are back online.',
      icon: CloudOff,
    };
  if (s.phase === 'error') return { tone: 'error', label: 'Sync problem', detail: s.error ?? 'Sync failed. It will retry automatically.', icon: AlertCircle };
  if (s.initialLoad) return { tone: 'busy', label: 'Downloading your library…', detail: 'Your decks and progress are being loaded from your account.', icon: Loader2 };
  if (s.phase === 'syncing' || s.phase === 'idle') return { tone: 'busy', label: 'Syncing…', detail: s.pending ? `Uploading ${plural(s.pending, 'change')}.` : 'Checking for changes.', icon: Loader2 };
  if (s.pending) return { tone: 'busy', label: `${plural(s.pending, 'change')} to sync`, detail: 'Saved on this device and uploading shortly.', icon: UploadCloud };
  return { tone: 'ok', label: 'Synced', detail: s.lastSyncedAt ? `Up to date · ${formatRelative(s.lastSyncedAt)}` : 'Up to date', icon: CheckCircle2 };
}

const TONE: Record<SyncView['tone'], string> = {
  ok: 'text-success',
  busy: 'text-accent',
  warn: 'text-warning',
  error: 'text-danger',
  muted: 'text-muted',
};

/** Compact icon + label for navigation bars. */
export function SyncBadge({ className, compact }: { className?: string; compact?: boolean }) {
  const { status } = useSync();
  const v = describeSync(status);
  const Icon = v.icon;
  return (
    <span className={cn('inline-flex min-w-0 items-center gap-1.5 text-xs', TONE[v.tone], className)} title={`${v.label}. ${v.detail}`} role="status" aria-live="polite">
      <Icon className={cn('h-3.5 w-3.5 shrink-0', v.tone === 'busy' && v.icon === Loader2 && 'animate-spin')} aria-hidden />
      {compact ? <span className="sr-only">{v.label}</span> : <span className="truncate">{v.label}</span>}
    </span>
  );
}

/** A panel with the current status and a "Sync now" button (dashboard, settings). */
export function SyncStatusCard({ className }: { className?: string }) {
  const { status, active, syncNow } = useSync();
  const { cloudEnabled, status: authStatus, signIn, signingIn } = useAuth();
  const [busy, setBusy] = useState(false);
  const v = describeSync(status);
  const Icon = v.icon;
  return (
    <div className={cn('flex items-center gap-3 rounded-xl border border-border bg-surface px-4 py-3', className)}>
      <span className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-subtle', TONE[v.tone])}>
        <Icon className={cn('h-[18px] w-[18px]', v.tone === 'busy' && v.icon === Loader2 && 'animate-spin')} aria-hidden />
      </span>
      <div className="min-w-0 flex-1" role="status" aria-live="polite">
        <p className="truncate text-sm font-medium">{v.label}</p>
        <p className="text-xs text-muted">{v.detail}</p>
      </div>
      {active ? (
        <Button
          size="sm"
          variant="ghost"
          icon={<RefreshCw className={cn('h-4 w-4', busy && 'animate-spin')} />}
          disabled={busy || status.phase === 'syncing'}
          onClick={async () => {
            setBusy(true);
            try {
              await syncNow();
            } catch {
              /* status shows the error */
            } finally {
              setBusy(false);
            }
          }}
        >
          {status.phase === 'error' ? 'Retry' : 'Sync now'}
        </Button>
      ) : cloudEnabled && authStatus !== 'signedIn' ? (
        <Button size="sm" variant="soft" loading={signingIn} onClick={signIn}>
          Sign in
        </Button>
      ) : null}
    </div>
  );
}
