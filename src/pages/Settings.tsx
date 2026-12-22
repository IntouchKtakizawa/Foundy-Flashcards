import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Link, useLocation } from 'react-router-dom';
import { AlertTriangle, Check, ChevronRight, Database, Download, HardDrive, Info, Keyboard, Monitor, Moon, Palette, RotateCcw, ShieldCheck, Sun, Target, Trash2, Upload } from 'lucide-react';
import { db, getStorageEstimate, requestPersistentStorage } from '@/db/database';
import { deleteAllData, resetStudyStatistics } from '@/db/repo';
import { usePreferences } from '@/state/preferences';
import { useToast } from '@/state/toast';
import { exportAllDecks, exportFullBackup } from '@/lib/backup/exportDeck';
import { restoreBackup, validateBackup, type BackupValidation, type RestoreStrategy } from '@/lib/backup/backup';
import { cn, formatBytes, formatRelative } from '@/lib/utils';
import { STUDY_MODE_LABELS, type AccentColor, type StudyMode } from '@/types';
import { Button } from '@/components/ui/Button';
import { Input, Select } from '@/components/ui/Field';
import { ConfirmDialog, Dialog } from '@/components/ui/Dialog';
import { Disclosure, Kbd, PageHeader, Segmented, Switch } from '@/components/ui/misc';
import { AccountSection } from '@/components/account/AccountSection';
import { SnapshotsPanel } from '@/components/account/SnapshotsPanel';
import { saveSnapshot } from '@/lib/backup/snapshots';
import { useAuth } from '@/state/auth';
import { notificationStatus, reminderAt } from '@/lib/reminders/reminders';

const ACCENTS: Array<{ value: AccentColor; label: string; swatch: string }> = [
  { value: 'foundy', label: 'DevFoundy', swatch: '#b8421f' },
  { value: 'violet', label: 'Violet', swatch: '#7c3aed' },
  { value: 'indigo', label: 'Indigo', swatch: '#4f46e5' },
  { value: 'blue', label: 'Blue', swatch: '#2563eb' },
  { value: 'teal', label: 'Teal', swatch: '#0d8078' },
  { value: 'rose', label: 'Rose', swatch: '#cd2154' },
  { value: 'amber', label: 'Amber', swatch: '#b45309' },
];

function Section({ id, title, description, icon, children }: { id: string; title: string; description?: string; icon: ReactNode; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={`${id}-h`} className="panel">
      <div className="flex items-start gap-3 border-b border-border px-4 py-4 sm:px-5">
        <span className="mt-0.5 text-accent">{icon}</span>
        <div>
          <h2 id={`${id}-h`} className="text-sm font-semibold">
            {title}
          </h2>
          {description && <p className="mt-0.5 text-xs text-muted">{description}</p>}
        </div>
      </div>
      <div className="space-y-5 p-4 sm:p-5">{children}</div>
    </section>
  );
}

const SESSION_GOALS = [0, 5, 10, 20, 30, 50, 100];

function GoalsSection() {
  const { prefs, update } = usePreferences();
  const [permission, setPermission] = useState(notificationStatus);
  const goals = SESSION_GOALS.includes(prefs.sessionGoal) ? SESSION_GOALS : [...SESSION_GOALS, prefs.sessionGoal].sort((a, b) => a - b);

  const askPermission = async () => {
    if (notificationStatus() !== 'default') return setPermission(notificationStatus());
    setPermission(await Notification.requestPermission());
  };

  return (
    <Section id="goals" title="Goals and reminders" icon={<Target className="h-4 w-4" />} description="All optional. Missing a day costs nothing and no cards are lost.">
      <div className="grid gap-4 sm:grid-cols-2">
        <Input
          label="Daily goal (cards)"
          type="number"
          inputMode="numeric"
          min={1}
          max={1000}
          value={prefs.dailyTarget}
          hint="Progress is shown on the home screen."
          onChange={(e) => {
            const v = Math.max(1, Math.min(1000, Number(e.target.value) || 1));
            void update({ dailyTarget: v });
          }}
        />
        <Select label="Session goal" value={prefs.sessionGoal} onChange={(e) => update({ sessionGoal: Number(e.target.value) })} hint="Cards to aim for in one study session.">
          {goals.map((n) => (
            <option key={n} value={n}>
              {n === 0 ? 'No goal' : `${n} cards`}
            </option>
          ))}
        </Select>
      </div>
      <Switch
        label="Daily study reminder"
        description="Shows a gentle note in the app when cards are waiting and you haven’t studied that day. Reminders only work while Foundy is open: they cannot fire when the app or browser is closed."
        checked={prefs.reminderEnabled}
        onChange={(reminderEnabled) => {
          void update({ reminderEnabled });
          if (reminderEnabled) void askPermission();
        }}
      />
      {prefs.reminderEnabled && (
        <div className="space-y-3">
          <Input
            label="Reminder time"
            type="time"
            defaultValue={prefs.reminderTime}
            key={prefs.reminderTime}
            hint="Your device’s local time."
            onBlur={(e) => {
              if (reminderAt(e.target.value) !== null) void update({ reminderTime: e.target.value });
            }}
          />
          <p className="text-xs text-muted" role="status">
            {permission === 'granted'
              ? 'System notifications are allowed on this device.'
              : permission === 'denied'
                ? 'System notifications are blocked in your browser settings. The in-app note still appears.'
                : permission === 'unsupported'
                  ? 'This browser has no system notifications. The in-app note still appears.'
                  : 'System notifications are not allowed yet. The in-app note still appears.'}
          </p>
          {permission === 'default' && (
            <Button size="sm" variant="outline" onClick={askPermission}>
              Allow notifications
            </Button>
          )}
        </div>
      )}
    </Section>
  );
}

function Row({ label, description, children }: { label: string; description?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
      <div className="min-w-0">
        <p className="text-sm font-medium">{label}</p>
        {description && <p className="mt-0.5 text-xs text-muted">{description}</p>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

export function SettingsPage() {
  const { prefs, update } = usePreferences();
  const toast = useToast();
  const [storage, setStorage] = useState<{ usage: number; quota: number } | null>(null);
  const [persisted, setPersisted] = useState<boolean | null>(null);
  const [restoreData, setRestoreData] = useState<{ raw: unknown; name: string; validation: BackupValidation } | null>(null);
  const [strategy, setStrategy] = useState<RestoreStrategy>('merge');
  const [restoring, setRestoring] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const [confirmWipe, setConfirmWipe] = useState(false);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const lastBackup = useLiveQuery(() => db.meta.get('lastBackupAt'), []);
  const counts = useLiveQuery(async () => ({ decks: await db.decks.count(), cards: await db.cards.count(), reviews: await db.reviews.count() }), []);

  const { status: authStatus } = useAuth();
  const signedIn = authStatus === 'signedIn' && db.syncEnabled;
  const location = useLocation();
  useEffect(() => {
    if (!location.hash) return;
    const el = document.getElementById(location.hash.slice(1));
    if (el) window.setTimeout(() => el.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50);
  }, [location.hash]);

  useEffect(() => {
    void getStorageEstimate().then(setStorage);
    void navigator.storage?.persisted?.().then(setPersisted).catch(() => setPersisted(null));
  }, [counts?.cards]);

  const pickRestore = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > 200 * 1024 * 1024) {
      toast.error('Backup too large', 'Files over 200 MB cannot be restored in the browser.');
      return;
    }
    try {
      const raw = JSON.parse(await file.text()) as unknown;
      const validation = validateBackup(raw);
      setStrategy('merge');
      setRestoreData({ raw, name: file.name, validation });
    } catch {
      setRestoreData({ raw: null, name: file.name, validation: { ok: false, errors: ['This file is not valid JSON.'], warnings: [], kind: null, counts: { decks: 0, cards: 0, folders: 0, reviews: 0, sessions: 0 } } });
    }
  };

  const doRestore = async () => {
    if (!restoreData?.validation.ok) return;
    setRestoring(true);
    try {
      if (strategy === 'replace') {
        await saveSnapshot('Before restoring a backup (replace)'); // restorable from Settings
        await exportFullBackup().catch(() => undefined); // and a downloaded copy
      }
      const s = await restoreBackup(restoreData.raw, strategy);
      toast.success('Backup restored', `${s.decks} decks, ${s.cards} cards and ${s.reviews} reviews ${strategy === 'merge' ? 'merged into' : 'now on'} this device.`);
      setRestoreData(null);
    } catch (e) {
      toast.error('Restore failed — nothing was changed', (e as Error).message);
    } finally {
      setRestoring(false);
    }
  };

  const modes = Object.keys(STUDY_MODE_LABELS) as StudyMode[];

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader
        title="Settings"
        description={signedIn ? 'Synced with your account. Only the everyday options are shown — the rest are under “More settings”.' : 'Saved on this device. Only the everyday options are shown — the rest are under “More settings”.'}
      />

      <AccountSection />

      <Section id="basics" title="Basics" icon={<Palette className="h-4 w-4" />}>
        <Row label="Theme">
          <Segmented
            label="Theme"
            value={prefs.theme}
            onChange={(theme) => update({ theme })}
            options={[
              { value: 'light', label: 'Light', icon: <Sun className="h-3.5 w-3.5" aria-hidden /> },
              { value: 'dark', label: 'Dark', icon: <Moon className="h-3.5 w-3.5" aria-hidden /> },
              { value: 'system', label: 'Auto', icon: <Monitor className="h-3.5 w-3.5" aria-hidden /> },
            ]}
          />
        </Row>
        <Row label="Accent colour">
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Accent colour">
            {ACCENTS.map((a) => (
              <button
                key={a.value}
                role="radio"
                aria-checked={prefs.accent === a.value}
                aria-label={a.label}
                title={a.label}
                onClick={() => update({ accent: a.value })}
                className={cn('flex h-8 w-8 items-center justify-center rounded-full ring-offset-2 ring-offset-surface coarse:h-11 coarse:w-11', prefs.accent === a.value && 'ring-2 ring-fg/50')}
                style={{ background: a.swatch }}
              >
                {prefs.accent === a.value && <Check className="h-4 w-4 text-white" aria-hidden />}
              </button>
            ))}
          </div>
        </Row>
        <Select label="Default study mode" value={prefs.defaultStudyMode} onChange={(e) => update({ defaultStudyMode: e.target.value as StudyMode })} hint="Used when you tap Study.">
          {modes.map((m) => (
            <option key={m} value={m}>
              {STUDY_MODE_LABELS[m]}
            </option>
          ))}
        </Select>
      </Section>

      <GoalsSection />

      <Section id="backup" title="Back up your cards" icon={<Database className="h-4 w-4" />} description={signedIn ? 'Your cards are backed up to your Google account. You can still download a backup file to keep yourself.' : 'Your cards live only in this browser. Clearing browser data deletes them, so download a backup now and then.'}>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-muted">
            Last backup: <span className="font-medium text-fg">{lastBackup?.value ? formatRelative(lastBackup.value as number) : 'never'}</span>
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              icon={<Download className="h-4 w-4" />}
              onClick={async () => {
                try {
                  await exportFullBackup();
                  toast.success('Backup downloaded', 'Includes decks, cards, folders, study history and settings.');
                } catch (e) {
                  toast.error('Backup failed', (e as Error).message);
                }
              }}
            >
              Download backup
            </Button>
            <Button variant="outline" icon={<Upload className="h-4 w-4" />} onClick={() => fileRef.current?.click()}>
              Restore
            </Button>
            <input
              ref={fileRef}
              type="file"
              accept=".json,application/json"
              className="sr-only"
              aria-label="Choose a backup file"
              onChange={(e) => {
                void pickRestore(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </div>
        </div>
        <SnapshotsPanel />
      </Section>

      <div className="space-y-3">
        <h2 className="px-1 text-xs font-semibold uppercase tracking-wide text-muted">More settings</h2>

        <Disclosure summary="Study scheduling" hint="Card order, new cards per day, memory target, answer checking" icon={<RotateCcw className="h-4 w-4" />}>
          <div className="space-y-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <Select label="Default card order" value={prefs.cardOrder} onChange={(e) => update({ cardOrder: e.target.value as typeof prefs.cardOrder })} hint="Spaced repetition always shows due cards first.">
                <option value="original">Deck order</option>
                <option value="shuffled">Shuffled</option>
                <option value="difficult-first">Difficult cards first</option>
              </Select>
              <Input
                label="New cards per day"
                type="number"
                inputMode="numeric"
                min={0}
                max={500}
                value={prefs.newCardsPerDay}
                hint="Limit for spaced repetition."
                onChange={(e) => {
                  const v = Math.max(0, Math.min(500, Number(e.target.value) || 0));
                  void update({ newCardsPerDay: v });
                }}
              />
            </div>
            <div>
              <label htmlFor="retention" className="field-label">
                Target memory retention: {Math.round(prefs.desiredRetention * 100)}%
              </label>
              <input
                id="retention"
                type="range"
                min={0.8}
                max={0.97}
                step={0.01}
                value={prefs.desiredRetention}
                onChange={(e) => update({ desiredRetention: Number(e.target.value) })}
                className="h-6 w-full accent-[rgb(var(--accent))] coarse:h-11"
              />
              <p className="field-hint">Higher means more frequent reviews. 90% suits most learners.</p>
            </div>
            <Row label="Answer checking" description="How strictly Written mode compares your typed answer. You can always override it.">
              <Segmented
                label="Answer comparison sensitivity"
                value={prefs.answerSensitivity}
                onChange={(answerSensitivity) => update({ answerSensitivity })}
                options={[
                  { value: 'strict', label: 'Strict' },
                  { value: 'normal', label: 'Normal' },
                  { value: 'lenient', label: 'Lenient' },
                ]}
              />
            </Row>
            <Switch label="Ignore punctuation in written answers" description="Full stops, commas, quotes and brackets won’t affect marking." checked={prefs.ignorePunctuation} onChange={(ignorePunctuation) => update({ ignorePunctuation })} />
          </div>
        </Disclosure>

        <Disclosure summary="Animations & keyboard shortcuts" icon={<Keyboard className="h-4 w-4" />}>
          <div className="space-y-5">
            <Row label="Animations" description="“System” follows your device’s reduce-motion setting.">
              <Segmented
                label="Animations"
                value={prefs.motion}
                onChange={(motion) => update({ motion })}
                options={[
                  { value: 'system', label: 'System' },
                  { value: 'full', label: 'Full' },
                  { value: 'reduced', label: 'Reduced' },
                ]}
              />
            </Row>
            <Switch label="Enable keyboard shortcuts" checked={prefs.keyboardShortcuts} onChange={(keyboardShortcuts) => update({ keyboardShortcuts })} />
            <dl className={cn('grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2', !prefs.keyboardShortcuts && 'opacity-50')}>
              {[
                [['Ctrl', 'K'], 'Search everything'],
                [['/'], 'Search everything'],
                [['Space'], 'Flip card'],
                [['←', '→'], 'Previous / next card'],
                [['1', '2', '3', '4'], 'Again · Hard · Good · Easy'],
                [['H'], 'Show hint'],
                [['F'], 'Mark for revision'],
                [['Enter'], 'Submit answer'],
                [['Ctrl', 'Enter'], 'Save card (editor)'],
                [['Ctrl', 'P'], 'Flip preview (editor)'],
              ].map(([keys, what]) => (
                <div key={(what as string) + (keys as string[]).join()} className="flex items-center justify-between gap-3">
                  <dt className="text-muted">{what as string}</dt>
                  <dd className="flex gap-1">
                    {(keys as string[]).map((k) => (
                      <Kbd key={k}>{k}</Kbd>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        </Disclosure>

        <Disclosure summary="Storage & exports" hint="How much space Foundy uses, export every deck" icon={<HardDrive className="h-4 w-4" />}>
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-xl border border-border p-3">
                <p className="text-xs text-muted">Stored</p>
                <p className="mt-1 text-sm font-medium">{counts ? `${counts.decks} decks · ${counts.cards} cards` : '…'}</p>
              </div>
              <div className="rounded-xl border border-border p-3">
                <p className="text-xs text-muted">Storage used</p>
                <p className="mt-1 text-sm font-medium">{storage ? `${formatBytes(storage.usage)} of ${formatBytes(storage.quota)}` : 'Unavailable'}</p>
              </div>
            </div>
            <div className="flex items-start gap-3 rounded-xl border border-warning/30 bg-warning/5 p-4 text-sm">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
              <div className="min-w-0">
                <p className="font-medium">{signedIn ? 'Clearing browser data removes this device’s copy' : 'Clearing your browser data deletes your flashcards'}</p>
                <p className="mt-0.5 text-muted">
                  {signedIn
                    ? 'Synced decks can be downloaded again after signing in, but recently deleted items and safety snapshots exist only in this browser.'
                    : 'Without a signed-in account, “Clear site data”, private browsing, or uninstalling the browser can permanently remove everything.'}
                </p>
                <p className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-muted">
                  <ShieldCheck className={cn('h-3.5 w-3.5', persisted ? 'text-success' : 'text-muted')} aria-hidden />
                  {persisted ? 'Persistent storage is granted — the browser won’t evict your data automatically.' : 'Persistent storage not granted yet.'}
                  {!persisted && (
                    <button className="font-medium text-accent hover:underline coarse:min-h-11" onClick={async () => setPersisted(await requestPersistentStorage())}>
                      Request it
                    </button>
                  )}
                </p>
              </div>
            </div>
            <Button
              variant="outline"
              icon={<Download className="h-4 w-4" />}
              onClick={async () => {
                await exportAllDecks();
                toast.success('All decks exported');
              }}
            >
              Export all decks
            </Button>
            <p className="text-xs text-muted">Single decks can be exported as Foundy JSON, CSV or TXT from each deck’s menu.</p>
          </div>
        </Disclosure>

        <Disclosure summary={<span className="text-danger">Danger zone</span>} hint="Reset statistics or delete everything" icon={<AlertTriangle className="h-4 w-4 text-danger" />} className="border-danger/30">
          <div className="space-y-5">
            <Row label="Reset study statistics" description="Deletes review history and sessions and resets every card to New. Decks and cards are kept.">
              <Button variant="outline" className="text-danger" icon={<RotateCcw className="h-4 w-4" />} onClick={() => setConfirmReset(true)}>
                Reset statistics
              </Button>
            </Row>
            <Row label="Delete all local data" description="Permanently removes every deck, card, folder, statistic and setting from this browser.">
              <Button variant="danger" icon={<Trash2 className="h-4 w-4" />} onClick={() => setConfirmWipe(true)}>
                Delete everything
              </Button>
            </Row>
          </div>
        </Disclosure>
      </div>

      <Link to="/trash" className="panel flex min-h-11 items-center gap-3 px-5 py-4 text-sm hover:bg-subtle/60">
        <Trash2 className="h-4 w-4 text-accent" aria-hidden />
        <span className="flex-1">
          <span className="block font-medium">Recently deleted</span>
          <span className="block text-xs text-muted">Restore decks and cards you removed</span>
        </span>
        <ChevronRight className="h-4 w-4 text-muted" aria-hidden />
      </Link>

      <Link to="/about" className="panel flex min-h-11 items-center gap-3 px-5 py-4 text-sm hover:bg-subtle/60">
        <Info className="h-4 w-4 text-accent" aria-hidden />
        <span className="flex-1">
          <span className="block font-medium">About Foundy Flashcards</span>
          <span className="block text-xs text-muted">Version, privacy and how it works</span>
        </span>
        <ChevronRight className="h-4 w-4 text-muted" aria-hidden />
      </Link>

      <Dialog
        open={!!restoreData}
        onClose={() => setRestoreData(null)}
        title="Restore from backup"
        description={restoreData?.name}
        footer={
          <>
            <Button variant="outline" onClick={() => setRestoreData(null)}>
              Cancel
            </Button>
            <Button variant={strategy === 'replace' ? 'danger' : 'primary'} disabled={!restoreData?.validation.ok} loading={restoring} onClick={doRestore}>
              {strategy === 'replace' ? 'Replace my data' : 'Merge into my data'}
            </Button>
          </>
        }
      >
        {restoreData && (
          <div className="space-y-4 text-sm">
            {restoreData.validation.ok ? (
              <>
                <div className="rounded-xl border border-success/30 bg-success/5 p-3">
                  <p className="flex items-center gap-2 font-medium text-success">
                    <Check className="h-4 w-4" aria-hidden /> Valid {restoreData.validation.kind === 'backup' ? 'Foundy backup' : 'Foundy deck file'}
                  </p>
                  <p className="mt-1 text-muted">
                    {restoreData.validation.counts.decks} decks · {restoreData.validation.counts.cards} cards
                    {restoreData.validation.kind === 'backup' && ` · ${restoreData.validation.counts.folders} folders · ${restoreData.validation.counts.reviews} reviews · ${restoreData.validation.counts.sessions} sessions`}
                  </p>
                </div>
                {restoreData.validation.warnings.map((w) => (
                  <p key={w} className="text-xs text-warning">
                    {w}
                  </p>
                ))}
                {restoreData.validation.kind === 'backup' ? (
                  <fieldset className="space-y-2">
                    <legend className="field-label">How should it be restored?</legend>
                    {(
                      [
                        ['merge', 'Merge (recommended)', 'Add the backup alongside your current data. Nothing existing is overwritten; clashing records get new IDs.'],
                        ['replace', 'Replace', 'Delete everything currently on this device, then restore the backup exactly. A safety backup of your current data is downloaded first.'],
                      ] as const
                    ).map(([v, title, desc]) => (
                      <label key={v} className={cn('flex cursor-pointer gap-3 rounded-xl border p-3', strategy === v ? 'border-accent bg-accent-soft/50' : 'border-border hover:bg-subtle')}>
                        <input type="radio" name="strategy" value={v} checked={strategy === v} onChange={() => setStrategy(v)} className="mt-1 accent-[rgb(var(--accent))]" />
                        <span>
                          <span className="block font-medium">{title}</span>
                          <span className="block text-xs text-muted">{desc}</span>
                        </span>
                      </label>
                    ))}
                  </fieldset>
                ) : (
                  <p className="text-muted">The deck(s) will be added as new decks, keeping their study progress.</p>
                )}
              </>
            ) : (
              <div role="alert" className="rounded-xl border border-danger/30 bg-danger/5 p-3">
                <p className="font-medium text-danger">This file can’t be restored</p>
                <ul className="mt-1 list-disc pl-5 text-muted">
                  {restoreData.validation.errors.map((e) => (
                    <li key={e}>{e}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </Dialog>

      <ConfirmDialog
        open={confirmReset}
        onClose={() => setConfirmReset(false)}
        destructive
        title="Reset all study statistics?"
        confirmLabel="Reset statistics"
        confirmPhrase="RESET"
        loading={busy}
        description={`All review history, sessions, streaks and spaced-repetition scheduling will be erased${signedIn ? ' on all your devices' : ''}. Your decks and cards stay. A safety snapshot is saved on this device first.`}
        onConfirm={async () => {
          setBusy(true);
          try {
            await saveSnapshot('Before resetting statistics');
            await resetStudyStatistics();
            toast.success('Study statistics reset');
            setConfirmReset(false);
          } finally {
            setBusy(false);
          }
        }}
      />
      <ConfirmDialog
        open={confirmWipe}
        onClose={() => setConfirmWipe(false)}
        destructive
        title={signedIn ? 'Delete all data in your account?' : 'Delete all local data?'}
        confirmLabel="Delete everything"
        confirmPhrase="DELETE"
        loading={busy}
        description={
          signedIn
            ? 'Every deck, card, folder, statistic and setting in your account will be deleted — on this device and on all your other devices. Shared links you created keep working until you stop sharing them. A safety snapshot is saved on this device first.'
            : 'Every deck, card, folder, statistic and setting on this device will be permanently deleted. A safety snapshot is kept on this device; export a backup too if you might want it back.'
        }
        onConfirm={async () => {
          setBusy(true);
          try {
            await saveSnapshot('Before deleting all data');
            await deleteAllData();
            toast.success(signedIn ? 'All data deleted from your account' : 'All local data deleted');
            setConfirmWipe(false);
          } finally {
            setBusy(false);
          }
        }}
      />
    </div>
  );
}
