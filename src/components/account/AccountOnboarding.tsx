import { useEffect, useState } from 'react';
import { db, openGuestDatabase } from '@/db/database';
import { getMigrationDecision, hasGuestData } from '@/sync/migration';
import { useAuth } from '@/state/auth';
import { useSync } from '@/state/sync';
import { MigrationDialog } from './MigrationDialog';

/**
 * After signing in on a device that already has a signed-out library, offer
 * (once) to bring it into the account. Waits for the first download of the
 * account so duplicates are detected against what is already in the cloud.
 */
export function AccountOnboarding() {
  const { status: authStatus } = useAuth();
  const { status, active } = useSync();
  const [open, setOpen] = useState(false);
  const ready = active && authStatus === 'signedIn' && (!status.initialLoad || status.phase === 'offline' || status.phase === 'error');

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    (async () => {
      if (await getMigrationDecision(db)) return;
      const guest = openGuestDatabase();
      try {
        if (await hasGuestData(guest)) {
          if (!cancelled) setOpen(true);
        }
      } finally {
        guest.close();
      }
    })().catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [ready]);

  return <MigrationDialog open={open} onClose={() => setOpen(false)} />;
}
