import { dayKey } from '@/lib/utils';

/**
 * Optional, device-local study reminders. There is no push server, so a reminder
 * can only appear while the app is open. Which day a reminder was shown or
 * dismissed is remembered in localStorage; no study data is stored or changed.
 */
export interface ReminderMarks {
  notified?: string;
  dismissed?: string;
}

/** Today's reminder time as a timestamp, or null when "HH:MM" is not valid. */
export function reminderAt(time: string, now = Date.now()): number | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
  if (!m) return null;
  const d = new Date(now);
  d.setHours(Number(m[1]), Number(m[2]), 0, 0);
  return d.getTime();
}

export interface ReminderInput {
  enabled: boolean;
  time: string;
  now: number;
  studiedToday: boolean;
  /** Cards that are due or new. Nothing to study means nothing to say. */
  waiting: number;
  marks: ReminderMarks;
}

export function reminderState({ enabled, time, now, studiedToday, waiting, marks }: ReminderInput): { show: boolean; notify: boolean } {
  const at = reminderAt(time, now);
  const today = dayKey(now);
  const show = enabled && at !== null && now >= at && !studiedToday && waiting > 0 && marks.dismissed !== today;
  return { show, notify: show && marks.notified !== today };
}

const KEY = 'foundy:reminder';

export function readMarks(workspace: string): ReminderMarks {
  try {
    return JSON.parse(localStorage.getItem(`${KEY}:${workspace}`) ?? '{}') as ReminderMarks;
  } catch {
    return {};
  }
}

export function writeMarks(workspace: string, marks: ReminderMarks): void {
  try {
    localStorage.setItem(`${KEY}:${workspace}`, JSON.stringify(marks));
  } catch {
    /* storage unavailable: the reminder may show again after a reload */
  }
}

export type NotificationStatus = NotificationPermission | 'unsupported';

export function notificationStatus(): NotificationStatus {
  return typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;
}

export async function showNotification(title: string, body: string): Promise<void> {
  if (notificationStatus() !== 'granted') return;
  const options = { body, tag: 'foundy-reminder', icon: 'icons/icon-192.png' };
  try {
    const n = new Notification(title, options);
    n.onclick = () => {
      window.focus();
      n.close();
    };
  } catch {
    // Some mobile browsers only allow notifications through the service worker.
    const reg = await navigator.serviceWorker?.getRegistration();
    await reg?.showNotification(title, options);
  }
}
