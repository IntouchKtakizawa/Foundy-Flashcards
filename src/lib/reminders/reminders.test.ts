import { describe, expect, it } from 'vitest';
import { reminderAt, reminderState, type ReminderInput } from './reminders';
import { dayKey } from '@/lib/utils';

const now = new Date(2026, 5, 10, 18, 30).getTime();
const base: ReminderInput = { enabled: true, time: '18:00', now, studiedToday: false, waiting: 3, marks: {} };

describe('study reminders', () => {
  it('rejects malformed times', () => {
    expect(reminderAt('25:00', now)).toBeNull();
    expect(reminderAt('', now)).toBeNull();
  });

  it('shows after the chosen local time, once notified per day', () => {
    expect(reminderState(base)).toEqual({ show: true, notify: true });
    expect(reminderState({ ...base, time: '19:00' }).show).toBe(false);
    expect(reminderState({ ...base, marks: { notified: dayKey(now) } })).toEqual({ show: true, notify: false });
  });

  it('stays quiet when off, studied, dismissed or nothing is waiting', () => {
    for (const patch of [{ enabled: false }, { studiedToday: true }, { waiting: 0 }, { marks: { dismissed: dayKey(now) } }]) {
      expect(reminderState({ ...base, ...patch })).toEqual({ show: false, notify: false });
    }
  });
});
