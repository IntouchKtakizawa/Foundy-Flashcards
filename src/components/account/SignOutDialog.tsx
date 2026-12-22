import { useEffect, useState } from 'react';
import { AlertTriangle, Download, LogOut } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { MAX_INLINE_IMAGE_CHARS, STORAGE_ENABLED } from '@/cloud/config';
import { db } from '@/db/database';
import { pendingChanges } from '@/sync/pending';
import { useAuth } from '@/state/auth';
import { useSync } from '@/state/sync';
import { useToast } from '@/state/toast';
import { exportFullBackup } from '@/lib/backup/exportDeck';
import { plural } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Checkbox } from '@/components/ui/misc';

/**
 * Signing out on a shared computer must not leave the account's flashcards
 * behind for the next person, so by default the device copy is removed.
 * Before that, we try to upload anything pending and warn if we can't.
 */
export function SignOutDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { signOut, user } = useAuth();
  const { status, syncNow, active } = useSync();
  const toast = useToast();
  const [keep, setKeep] = useState(false);
  const [flushing, setFlushing] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open || !active) return;
    setFlushing(true);
    syncNow()
      .catch(() => undefined)
      .finally(() => setFlushing(false));
  }, [open, active, syncNow]);

  // Counted from the database: the engine's figure reads 0 if it never started.
  const unsynced = useLiveQuery(
    async () => {
      if (!open) return undefined; // not counted yet, so opening never flashes a stale answer
      if (!db.syncEnabled) return { changes: 0, localImages: 0 };
      return pendingChanges(db, STORAGE_ENABLED ? null : MAX_INLINE_IMAGE_CHARS).catch(() => null);
    },
    [open],
  );
  const counting = unsynced === undefined;
  const pending = unsynced?.changes ?? 0;
  const localImages = unsynced?.localImages ?? 0;
  // Editor drafts are removed with the account copy, so they count as unsaved work.
  const drafts = open ? Object.keys(localStorage).filter((k) => k.startsWith(`foundy:draft:${db.name}:`)).length : 0;
  const unsaved = unsynced === null || pending > 0 || localImages > 0 || drafts > 0;
  const risky = unsaved && !keep;

  const doSignOut = async () => {
    setBusy(true);
    try {
      await signOut({ keepOfflineCopy: keep });
      toast.success('Signed out', keep ? 'Your library stays on this device for next time.' : 'Your account’s flashcards were removed from this device.');
      onClose();
    } catch (e) {
      toast.error('Could not sign out', (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="sm"
      title="Sign out?"
      description={user ? `Signed in as ${user.displayName}` : undefined}
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button variant={risky ? 'danger' : 'primary'} icon={<LogOut className="h-4 w-4" />} loading={busy} disabled={flushing || counting} onClick={doSignOut}>
            {!risky ? 'Sign out' : pending > 0 ? `Sign out and discard ${plural(pending, 'change')}` : 'Sign out and remove anyway'}
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        {flushing || counting ? (
          <p className="text-muted" role="status">
            Saving your latest changes to the cloud…
          </p>
        ) : unsaved ? (
          <div className="flex gap-2 rounded-lg bg-warning/10 p-3 text-warning" role="alert">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <div className="space-y-2">
              {unsynced === null && <p>Could not check whether everything has reached the cloud.</p>}
              {pending > 0 && (
                <p>
                  {plural(pending, 'change')} {pending === 1 ? 'has' : 'have'} not reached the cloud yet
                  {status.phase === 'offline' ? ' because you are offline' : ''}.
                </p>
              )}
              {drafts > 0 && <p>{plural(drafts, 'unsaved card draft')} will be discarded.</p>}
              {localImages > 0 && <p>{plural(localImages, 'card')} {localImages === 1 ? 'has a large image that exists' : 'have large images that exist'} only on this device.</p>}
              <Button size="sm" variant="outline" icon={<Download className="h-4 w-4" />} onClick={() => exportFullBackup().catch((e) => toast.error('Backup failed', (e as Error).message))}>
                Download a backup first
              </Button>
            </div>
          </div>
        ) : (
          <p className="text-muted">Everything is saved in your account. Sign in again on any device to pick up where you left off.</p>
        )}
        <Checkbox
          checked={keep}
          onChange={setKeep}
          label="Keep my flashcards on this device (only on a personal device). Unsynced changes will upload next time you sign in."
        />
        {!keep && <p className="text-xs text-muted">Your account’s decks and progress, including Recently deleted items and restore points, will be removed from this browser so the next person using it can’t see them. The signed-out library on this device is not affected.</p>}
      </div>
    </Dialog>
  );
}
