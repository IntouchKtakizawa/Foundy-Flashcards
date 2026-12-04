import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { History, LogOut, RotateCcw, Upload, UserRound, X } from 'lucide-react';
import { db } from '@/db/database';
import { useAuth } from '@/state/auth';
import { useToast } from '@/state/toast';
import { dismissConflict, restoreConflict } from '@/sync/conflicts';
import { formatRelative, plural } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Field';
import { Disclosure } from '@/components/ui/misc';
import { Avatar } from './Avatar';
import { GoogleMark } from './AccountMenu';
import { MigrationDialog } from './MigrationDialog';
import { SignOutDialog } from './SignOutDialog';
import { SyncStatusCard } from './SyncIndicator';

function Panel({ children, title, description }: { children: React.ReactNode; title: string; description?: string }) {
  return (
    <section id="account" aria-labelledby="account-h" className="panel scroll-mt-20">
      <div className="flex items-start gap-3 border-b border-border px-4 py-4 sm:px-5">
        <span className="mt-0.5 text-accent">
          <UserRound className="h-4 w-4" aria-hidden />
        </span>
        <div>
          <h2 id="account-h" className="text-sm font-semibold">
            {title}
          </h2>
          {description && <p className="mt-0.5 text-xs text-muted">{description}</p>}
        </div>
      </div>
      <div className="space-y-5 p-4 sm:p-5">{children}</div>
    </section>
  );
}

/** Settings → Account & sync. Renders nothing in local-only builds. */
export function AccountSection() {
  const { cloudEnabled, status, user, profile, signIn, signingIn, setPublicName } = useAuth();
  const toast = useToast();
  const [name, setName] = useState('');
  const [savingName, setSavingName] = useState(false);
  const [signOutOpen, setSignOutOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const conflicts = useLiveQuery(() => (db.syncEnabled ? db.conflicts.orderBy('at').reverse().toArray() : []), []);

  useEffect(() => {
    setName(profile?.publicName ?? user?.displayName ?? '');
  }, [profile?.publicName, user?.displayName]);

  if (!cloudEnabled) return null;

  if (status !== 'signedIn' || !user) {
    return (
      <Panel title="Account & sync" description="Optional. Without an account, everything stays on this device.">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <ul className="space-y-1 text-sm text-muted">
            <li>• Back up your decks and study progress to your Google account</li>
            <li>• Continue on your phone, tablet or school computer</li>
            <li>• Share decks with classmates</li>
          </ul>
          <Button size="lg" variant="outline" loading={signingIn || status === 'loading'} icon={<GoogleMark className="h-5 w-5" />} onClick={signIn}>
            Sign in with Google
          </Button>
        </div>
        <p className="text-xs text-muted">No new password needed. After signing in you can choose to bring this device’s flashcards into your account.</p>
      </Panel>
    );
  }

  const saveName = async () => {
    setSavingName(true);
    try {
      await setPublicName(name);
      toast.success('Public name saved', 'It is shown on decks you share from now on.');
    } catch (e) {
      toast.error('Could not save the name', (e as Error).message);
    } finally {
      setSavingName(false);
    }
  };

  return (
    <Panel title="Account & sync" description="Your flashcards and progress are saved to your Google account and kept in sync across your devices.">
      <div className="flex items-center gap-4">
        <Avatar name={user.displayName} photoURL={user.photoURL} size="lg" />
        <div className="min-w-0">
          <p className="truncate font-semibold">{user.displayName}</p>
          {user.email && <p className="truncate text-sm text-muted">{user.email}</p>}
          <p className="text-xs text-muted">Only you can see your email address.</p>
        </div>
      </div>

      <SyncStatusCard />

      <div>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <Input
            label="Public name"
            hint="Shown as the author of decks you share. Your email is never shown."
            value={name}
            maxLength={40}
            onChange={(e) => setName(e.target.value)}
            wrapClassName="flex-1"
          />
          <Button variant="outline" loading={savingName} disabled={!name.trim() || name.trim() === profile?.publicName} onClick={saveName} className="sm:mb-[22px]">
            Save name
          </Button>
        </div>
      </div>

      {!!conflicts?.length && (
        <Disclosure summary={`${plural(conflicts.length, 'edit')} replaced by newer changes`} hint="Kept so nothing is lost. Restore any you want back." icon={<History className="h-4 w-4" />}>
          <ul className="divide-y divide-border">
            {conflicts.map((c) => (
              <li key={c.id} className="flex items-center gap-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm">{c.label}</p>
                  <p className="text-xs text-muted">Your version from this device · {formatRelative(c.at)}</p>
                </div>
                <Button
                  size="sm"
                  variant="soft"
                  icon={<RotateCcw className="h-3.5 w-3.5" />}
                  onClick={() =>
                    restoreConflict(c).then(
                      () => toast.success('Restored your version'),
                      (e) => toast.error('Could not restore', (e as Error).message),
                    )
                  }
                >
                  Restore
                </Button>
                <Button size="icon-sm" variant="ghost" aria-label="Dismiss" onClick={() => void dismissConflict(c.id)}>
                  <X className="h-4 w-4" />
                </Button>
              </li>
            ))}
          </ul>
        </Disclosure>
      )}

      <div className="flex flex-wrap gap-2">
        <Button variant="outline" icon={<Upload className="h-4 w-4" />} onClick={() => setImportOpen(true)}>
          Import this device’s signed-out library
        </Button>
        <Button variant="ghost" icon={<LogOut className="h-4 w-4" />} onClick={() => setSignOutOpen(true)}>
          Sign out
        </Button>
      </div>

      <MigrationDialog open={importOpen} onClose={() => setImportOpen(false)} />
      <SignOutDialog open={signOutOpen} onClose={() => setSignOutOpen(false)} />
    </Panel>
  );
}
