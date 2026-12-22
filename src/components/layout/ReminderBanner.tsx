import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { Bell, X } from 'lucide-react';
import { db, workspaceKey } from '@/db/database';
import { usePreferences } from '@/state/preferences';
import { readMarks, reminderState, showNotification, writeMarks } from '@/lib/reminders/reminders';
import { dayKey, plural, startOfDay } from '@/lib/utils';
import { Button } from '@/components/ui/Button';

/** Re-render on an interval and whenever the tab becomes visible again. */
function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const tick = () => setNow(Date.now());
    tick();
    const id = window.setInterval(tick, 30_000);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [active]);
  return now;
}

function Reminder() {
  const { prefs } = usePreferences();
  const navigate = useNavigate();
  const now = useNow(true);
  const [, setDismissals] = useState(0);
  const day = startOfDay(now);
  const counts = useLiveQuery(async () => {
    const at = Date.now();
    const archived = new Set((await db.decks.toArray()).filter((d) => d.archived).map((d) => d.id));
    const waiting = await db.cards.filter((c) => !archived.has(c.deckId) && (c.srs.reps === 0 || c.due <= at)).count();
    const studied = await db.reviews.where('reviewedAt').aboveOrEqual(day).count();
    return { waiting, studied };
  }, [day, now]);

  const workspace = workspaceKey();
  const marks = readMarks(workspace);
  const state = counts
    ? reminderState({ enabled: prefs.reminderEnabled, time: prefs.reminderTime, now, studiedToday: counts.studied > 0, waiting: counts.waiting, marks })
    : { show: false, notify: false };
  const message = counts ? `${plural(counts.waiting, 'card')} ready whenever you are.` : '';

  useEffect(() => {
    if (!state.notify) return;
    writeMarks(workspace, { ...readMarks(workspace), notified: dayKey(day) });
    void showNotification('Time for some flashcards', message).catch(() => undefined);
  }, [state.notify, workspace, day, message]);

  if (!state.show) return null;
  return (
    <div role="status" className="mb-4 flex flex-wrap items-center gap-3 rounded-xl border border-accent/30 bg-accent-soft px-4 py-3">
      <Bell className="h-4 w-4 shrink-0 text-accent" aria-hidden />
      <p className="min-w-0 flex-1 text-sm">
        <span className="font-medium">Study reminder.</span> {message}
      </p>
      <Button size="sm" onClick={() => navigate('/study')}>
        Study
      </Button>
      <Button
        size="icon-sm"
        variant="ghost"
        aria-label="Dismiss reminder for today"
        onClick={() => {
          writeMarks(workspace, { ...readMarks(workspace), dismissed: dayKey(day) });
          setDismissals((n) => n + 1);
        }}
      >
        <X className="h-4 w-4" aria-hidden />
      </Button>
    </div>
  );
}

/** Opt-in only: nothing is queried unless reminders are switched on. */
export function ReminderBanner() {
  const { prefs } = usePreferences();
  return prefs.reminderEnabled ? <Reminder /> : null;
}
