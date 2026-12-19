// Who gets which notification (SPEC §3.1, §7). The cron handlers only decide this and enqueue one job
// per subscription; src/push/deliver.ts sends them. A job names the event, not the text: the text is
// written at send time in the subscription's language.

import { kyivInstant, kyivMinuteOfDay } from '../dates';
import { ALL_SUBQUEUES, intervalLabel, type DayHours, type Interval, type IsoDate } from '../model';
import type { DayChange } from '../history/poll';
import { diffForSubqueue, type Change } from '../schedule/diff';
import { dueReminders } from '../schedule/reminders';
import { stringsFor, Texts, type Lang } from '../text';
import type { PushStore } from './store';
import type { PushOptions } from './webpush';

export type Note =
  | { kind: 'change'; date: IsoDate; changes: Change[] }
  | { kind: 'reminder'; date: IsoDate; interval: Interval };

export interface PushJob {
  subId: string;
  note: Note;
}

/**
 * Change notifications for one successful check: one job per subscription and changed date. A device whose
 * quiet hours hold back changes too gets none during them (it is not sent later either).
 */
export async function changeJobs(
  result: { changes: DayChange[]; baseline: boolean },
  store: Pick<PushStore, 'idsForChange'>,
  now: Date,
): Promise<PushJob[]> {
  if (result.baseline || result.changes.length === 0) return [];
  const jobs: PushJob[] = [];
  const minute = kyivMinuteOfDay(now);
  for (const sq of ALL_SUBQUEUES) {
    const days = diffForSubqueue(result.changes, sq, now);
    if (days.length === 0) continue;
    const ids = await store.idsForChange(sq, minute);
    for (const id of ids) for (const d of days) jobs.push({ subId: id, note: { kind: 'change', date: d.date, changes: d.changes } });
  }
  return jobs;
}

/** Reminders due this minute, claimed in `sent` so a second run cannot send them again. */
export async function reminderJobs(
  days: ReadonlyMap<IsoDate, DayHours>,
  store: Pick<PushStore, 'claimReminder'>,
  now: Date,
): Promise<PushJob[]> {
  const jobs: PushJob[] = [];
  for (const r of dueReminders(days, now)) {
    const ids = await store.claimReminder(
      { sq: r.sq, lead: r.lead, date: r.date, start: r.interval.start, minute: kyivMinuteOfDay(r.at) },
      now,
    );
    for (const id of ids) jobs.push({ subId: id, note: { kind: 'reminder', date: r.date, interval: r.interval } });
  }
  return jobs;
}

/** What the service worker shows (src/sw/sw.ts reads these fields). */
export interface NotificationPayload {
  title: string;
  body: string;
  /** A later notification with the same tag replaces the earlier one on the device. */
  tag: string;
  url: string;
}

/** The text in the subscriber's language, and how long the push service may hold it. */
export function renderNote(note: Note, lang: Lang, now: Date): { payload: NotificationPayload; options: PushOptions } {
  const s = stringsFor(lang);
  const t = new Texts(s);
  if (note.kind === 'change') {
    const lines = note.changes.map((c) =>
      c.kind === 'added'
        ? s.changeAdded(intervalLabel(c.interval))
        : c.kind === 'cancelled'
          ? s.changeCancelled(intervalLabel(c.interval))
          : s.changeChanged(intervalLabel(c.old), intervalLabel(c.new)),
    );
    return {
      payload: { title: s.changeTitle(t.header(note.date)), body: lines.join('\n'), tag: `change-${note.date}`, url: '/' },
      // Old news after half a day; a newer change for the same date replaces an undelivered one.
      options: { ttl: 12 * 3600, urgency: 'normal', topic: `change-${note.date}` },
    };
  }
  const label = intervalLabel(note.interval);
  const startsIn = Math.floor((kyivInstant(note.date, note.interval.start).getTime() - now.getTime()) / 1000);
  return {
    payload: {
      title: 'Lampa',
      body: s.reminderText(label.slice(0, 5), label.slice(6), t.duration(note.interval.end - note.interval.start)),
      tag: `reminder-${note.date}-${note.interval.start}`,
      url: '/',
    },
    // Useless once the outage starts.
    options: { ttl: Math.max(60, startsIn), urgency: 'high' },
  };
}
