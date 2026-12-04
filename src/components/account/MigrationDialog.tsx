import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Download, Layers, Merge } from 'lucide-react';
import { db, openGuestDatabase, type FoundyDB } from '@/db/database';
import { exportBackupOf } from '@/lib/backup/exportDeck';
import { saveSnapshot } from '@/lib/backup/snapshots';
import { plural } from '@/lib/utils';
import { previewMigration, runMigration, setMigrationDecision, type MigrationMode, type MigrationPreview, type MigrationSummary } from '@/sync/migration';
import { useSync } from '@/state/sync';
import { useToast } from '@/state/toast';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Badge, Skeleton, Switch } from '@/components/ui/misc';

/**
 * Preview and import the signed-out library of this device into the account.
 * The signed-out library is only read; nothing in it is changed or deleted.
 */
export function MigrationDialog({ open, onClose, onDone }: { open: boolean; onClose: (dismissed: boolean) => void; onDone?: (s: MigrationSummary) => void }) {
  const toast = useToast();
  const { syncNow, status } = useSync();
  const [guest, setGuest] = useState<FoundyDB | null>(null);
  const [mode, setMode] = useState<MigrationMode>('merge');
  const [preview, setPreview] = useState<MigrationPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [done, setDone] = useState<MigrationSummary | null>(null);

  useEffect(() => {
    if (!open) return;
    const g = openGuestDatabase();
    setGuest(g);
    setDone(null);
    setError(null);
    return () => {
      g.close();
      setGuest(null);
    };
  }, [open]);

  useEffect(() => {
    if (!guest) return;
    let cancelled = false;
    setPreview(null);
    previewMigration(guest, db, mode)
      .then((p) => !cancelled && setPreview(p))
      .catch((e) => !cancelled && setError((e as Error).message));
    return () => {
      cancelled = true;
    };
  }, [guest, mode]);

  const t = preview?.totals;
  const nothingNew = !!t && t.newCards === 0 && t.newDecks === 0;

  const run = async () => {
    if (!guest) return;
    setRunning(true);
    setError(null);
    try {
      // A restorable snapshot of the account as it was, just in case.
      await saveSnapshot('Before importing this device’s library');
      const summary = await runMigration(guest, db, mode);
      await setMigrationDecision(db, 'imported');
      setDone(summary);
      onDone?.(summary);
      void syncNow().catch(() => undefined);
    } catch (e) {
      setError(`Nothing was imported: ${(e as Error).message}. You can try again.`);
    } finally {
      setRunning(false);
    }
  };

  const dismiss = async () => {
    await setMigrationDecision(db, 'dismissed').catch(() => undefined);
    onClose(true);
  };

  const rows = useMemo(() => preview?.decks.slice().sort((a, b) => a.name.localeCompare(b.name)) ?? [], [preview]);

  if (done) {
    return (
      <Dialog open={open} onClose={() => onClose(false)} size="sm" title="Your flashcards are in your account" footer={<Button onClick={() => onClose(false)}>Done</Button>}>
        <div className="flex gap-3 text-sm">
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-success" aria-hidden />
          <div className="space-y-1 text-muted">
            <p>
              Added {plural(done.cardsAdded, 'card')} in {plural(done.decksCreated, 'new deck')}
              {done.decksMerged ? ` and ${plural(done.decksMerged, 'existing deck')}` : ''}.
            </p>
            {done.cardsSkipped > 0 && <p>Skipped {plural(done.cardsSkipped, 'duplicate card')} already in your account{done.progressUpdated ? ` (kept the more recent progress for ${done.progressUpdated})` : ''}.</p>}
            <p>
              Brought over {plural(done.reviews, 'review')} and {plural(done.sessions, 'study session')}. {status.phase === 'offline' ? 'They will upload when you are back online.' : 'Uploading now.'}
            </p>
            <p>The signed-out library on this device is unchanged.</p>
          </div>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog
      open={open}
      onClose={() => onClose(false)}
      size="lg"
      title="Bring your flashcards into your account?"
      description="This device has flashcards from before you signed in. Import them to back them up and use them on your other devices. Nothing on this device is deleted."
      footer={
        <>
          <Button variant="ghost" onClick={dismiss} disabled={running}>
            Not now
          </Button>
          <Button onClick={run} loading={running} disabled={!preview || nothingNew}>
            {nothingNew ? 'Already imported' : t ? `Import ${plural(t.newCards, 'card')}` : 'Import'}
          </Button>
        </>
      }
    >
      <div className="space-y-4 text-sm">
        {!preview && !error && (
          <div className="space-y-2" aria-busy="true">
            <Skeleton className="h-16" />
            <Skeleton className="h-28" />
          </div>
        )}
        {error && <p className="rounded-lg bg-danger/10 p-3 text-danger">{error}</p>}
        {t && (
          <>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {[
                { label: 'Decks', value: t.decks },
                { label: 'New cards', value: t.newCards },
                { label: 'Duplicates skipped', value: t.duplicateCards },
                { label: 'Reviews', value: t.reviews },
              ].map((s) => (
                <div key={s.label} className="rounded-lg border border-border bg-subtle/40 px-3 py-2">
                  <p className="text-lg font-semibold tabular-nums">{s.value}</p>
                  <p className="text-xs text-muted">{s.label}</p>
                </div>
              ))}
            </div>
            <Switch
              checked={mode === 'merge'}
              onChange={(v) => setMode(v ? 'merge' : 'copy')}
              label="Merge decks with the same name"
              description="On: cards go into your existing deck of the same name and duplicates are skipped. Off: every deck is imported as a separate deck."
            />
            <ul className="max-h-64 divide-y divide-border overflow-y-auto rounded-lg border border-border">
              {rows.map((d) => (
                <li key={d.guestDeckId} className="flex items-center gap-3 px-3 py-2">
                  {d.kind === 'new' ? <Layers className="h-4 w-4 shrink-0 text-muted" aria-hidden /> : <Merge className="h-4 w-4 shrink-0 text-accent" aria-hidden />}
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{d.name}</p>
                    <p className="truncate text-xs text-muted">
                      {plural(d.cards, 'card')}
                      {d.duplicateCards ? ` · ${d.duplicateCards} already in your account` : ''}
                      {d.kind === 'merge' && d.targetDeckName ? ` · into “${d.targetDeckName}”` : ''}
                    </p>
                  </div>
                  <Badge tone={d.kind === 'new' ? 'neutral' : 'accent'}>{d.kind === 'new' ? 'New deck' : d.kind === 'merge' ? 'Merge' : 'Already imported'}</Badge>
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
              <span>Study progress and statistics come along. A safety snapshot of your account is saved first.</span>
              <Button size="sm" variant="outline" icon={<Download className="h-4 w-4" />} onClick={() => guest && exportBackupOf(guest, 'foundy-device-library').catch((e) => toast.error('Backup failed', (e as Error).message))}>
                Download a backup
              </Button>
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
}
