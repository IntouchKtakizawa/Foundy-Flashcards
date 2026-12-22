import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowLeft, Layers, RotateCcw, Trash2 } from 'lucide-react';
import { discardTrash, listTrash, pruneTrash, restoreTrash, TRASH_DAYS, TRASH_LIMIT, type TrashEntry } from '@/db/trash';
import { useToast } from '@/state/toast';
import { stripMarkdown } from '@/lib/markdown/render';
import { formatRelative, plural } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/Dialog';
import { EmptyState, PageHeader, Skeleton } from '@/components/ui/misc';

function contents(e: TrashEntry): string {
  if (e.kind === 'deck') return e.cards.length ? `Deck · ${plural(e.cards.length, 'card')}` : 'Deck details only';
  return plural(e.cards.length, 'card');
}

export function TrashPage() {
  const toast = useToast();
  const navigate = useNavigate();
  const entries = useLiveQuery(async () => {
    try {
      return await listTrash();
    } catch {
      return null;
    }
  }, []);
  const [discarding, setDiscarding] = useState<TrashEntry | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    pruneTrash().catch(() => {
      /* expiry can wait; listing still works */
    });
  }, []);

  const restore = async (e: TrashEntry) => {
    setBusy(e.id);
    try {
      const r = await restoreTrash(e.id);
      const parts = [r.decks ? plural(r.decks, 'deck') : '', r.cards ? plural(r.cards, 'card') : ''].filter(Boolean);
      const left = (await listTrash()).some((x) => x.id === e.id);
      if (left) toast.info('Partly restored', 'Some cards belong to a deck that is still deleted. Restore that deck, then restore this again.');
      else toast.success(parts.length ? `Restored ${parts.join(' and ')}` : 'Nothing to restore: it is already in your library');
    } catch (err) {
      toast.error('Could not restore', (err as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="mx-auto max-w-3xl">
      <Link to="/decks" className="-ml-2 mb-2 inline-flex min-h-10 items-center gap-1.5 rounded-lg px-2 text-sm text-muted hover:text-fg coarse:min-h-11">
        <ArrowLeft className="h-4 w-4" aria-hidden /> My decks
      </Link>
      <PageHeader title="Recently deleted" description={`Kept on this device only, for ${TRASH_DAYS} days and at most ${TRASH_LIMIT} items. Older items are removed for good.`} />

      {entries === undefined ? (
        <div className="space-y-3" aria-busy="true" aria-label="Loading deleted items">
          <Skeleton className="h-20" />
          <Skeleton className="h-20" />
        </div>
      ) : entries === null ? (
        <EmptyState icon={<Trash2 className="h-5 w-5" />} title="Could not read deleted items" description="Your browser storage did not respond. Reload the page to try again." action={<Button onClick={() => window.location.reload()}>Reload</Button>} />
      ) : entries.length === 0 ? (
        <EmptyState icon={<Trash2 className="h-5 w-5" />} title="Nothing here" description="Decks and cards you delete on this device appear here so you can bring them back." action={<Button variant="outline" icon={<Layers className="h-4 w-4" />} onClick={() => navigate('/decks')}>Back to decks</Button>} />
      ) : (
        <ul className="panel divide-y divide-border overflow-hidden">
          {entries.map((e) => (
            <li key={e.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{stripMarkdown(e.label) || '(image card)'}</p>
                <p className="mt-0.5 text-xs text-muted">
                  {contents(e)} · deleted {formatRelative(e.deletedAt).toLowerCase()}
                </p>
              </div>
              <div className="flex gap-2">
                <Button size="sm" variant="soft" icon={<RotateCcw className="h-3.5 w-3.5" />} loading={busy === e.id} disabled={!!busy} onClick={() => restore(e)} aria-label={`Restore ${e.label}`}>
                  Restore
                </Button>
                <Button size="sm" variant="ghost" className="text-danger hover:text-danger" icon={<Trash2 className="h-3.5 w-3.5" />} disabled={!!busy} onClick={() => setDiscarding(e)} aria-label={`Delete ${e.label} permanently`}>
                  Delete
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <ConfirmDialog
        open={!!discarding}
        onClose={() => setDiscarding(null)}
        destructive
        title="Delete permanently?"
        confirmLabel="Delete permanently"
        description={<>“{discarding?.label}” cannot be restored after this.</>}
        onConfirm={async () => {
          if (!discarding) return;
          try {
            await discardTrash(discarding.id);
            setDiscarding(null);
          } catch (err) {
            toast.error('Could not delete it', (err as Error).message);
          }
        }}
      />
    </div>
  );
}
