import { useLiveQuery } from 'dexie-react-hooks';
import { useState } from 'react';
import { Download, LifeBuoy, RotateCcw, Trash2 } from 'lucide-react';
import { db } from '@/db/database';
import { deleteSnapshot, getSnapshotBackup, restoreSnapshot, type SnapshotInfo } from '@/lib/backup/snapshots';
import { useToast } from '@/state/toast';
import { downloadText, formatBytes, formatRelative } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/Dialog';
import { Disclosure } from '@/components/ui/misc';

/** Automatic safety snapshots taken before risky operations (migration, replace-restore, delete all). */
export function SnapshotsPanel() {
  const toast = useToast();
  const snapshots = useLiveQuery(async () => (await db.snapshots.orderBy('createdAt').reverse().toArray()).map(({ id, createdAt, label, bytes }) => ({ id, createdAt, label, bytes })), []);
  const [restoring, setRestoring] = useState<SnapshotInfo | null>(null);
  const [busy, setBusy] = useState(false);
  if (!snapshots?.length) return null;

  return (
    <>
      <Disclosure summary="Safety snapshots" hint="Saved automatically before big changes, on this device only." icon={<LifeBuoy className="h-4 w-4" />}>
        <ul className="divide-y divide-border">
          {snapshots.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-2 py-2">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm">{s.label}</p>
                <p className="text-xs text-muted">
                  {formatRelative(s.createdAt)} · {formatBytes(s.bytes)}
                </p>
              </div>
              <Button size="sm" variant="ghost" icon={<Download className="h-3.5 w-3.5" />} onClick={async () => {
                const b = await getSnapshotBackup(s.id);
                if (b) downloadText(JSON.stringify(b), `foundy-snapshot-${new Date(s.createdAt).toISOString().slice(0, 10)}.json`, 'application/json');
              }}>
                Download
              </Button>
              <Button size="sm" variant="soft" icon={<RotateCcw className="h-3.5 w-3.5" />} onClick={() => setRestoring(s)}>
                Restore
              </Button>
              <Button size="icon-sm" variant="ghost" aria-label="Delete snapshot" onClick={() => void deleteSnapshot(s.id)}>
                <Trash2 className="h-4 w-4" />
              </Button>
            </li>
          ))}
        </ul>
      </Disclosure>
      <ConfirmDialog
        open={!!restoring}
        onClose={() => setRestoring(null)}
        title="Restore this snapshot?"
        confirmLabel="Restore"
        loading={busy}
        description={`Your library will be replaced with the snapshot “${restoring?.label ?? ''}”. A new snapshot of the current state is saved first, so you can undo this.`}
        onConfirm={async () => {
          if (!restoring) return;
          setBusy(true);
          try {
            const s = await restoreSnapshot(restoring.id);
            toast.success('Snapshot restored', `${s.decks} decks and ${s.cards} cards.`);
            setRestoring(null);
          } catch (e) {
            toast.error('Restore failed', (e as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      />
    </>
  );
}
