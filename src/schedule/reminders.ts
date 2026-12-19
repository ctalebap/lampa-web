// Reminders before an outage (RULES §5.8, SPEC §7).
// The app sets one alarm per interval; the site has no alarms, so a cron runs each minute and asks which
// reminders are due now. `sent` in D1 makes each fire once per (subscription, date, start).

import { addDays, kyivDate, kyivInstant } from '../dates';
import { ALL_SUBQUEUES, intervalsFor, type DayHours, type Interval, type IsoDate, type SubqueueId } from '../model';

/** The lead times a subscription can choose; 0 = off. */
export const LEAD_TIMES = [10, 15, 30, 60] as const;
export type LeadTime = 0 | (typeof LEAD_TIMES)[number];

export function parseLead(value: string | null | undefined): LeadTime | null {
  if (value == null || value.trim() === '') return null;
  const n = Number(value);
  return n === 0 || (LEAD_TIMES as readonly number[]).includes(n) ? (n as LeadTime) : null;
}

/** A cron run can be late or skipped; a reminder still goes out up to this long after its moment. */
export const CATCH_UP_MS = 10 * 60_000;

export interface DueReminder {
  sq: SubqueueId;
  date: IsoDate;
  interval: Interval;
  lead: LeadTime;
  /** start − lead. */
  at: Date;
}

/** When a reminder for `interval` on `date` with `lead` minutes should fire. */
export function reminderMoment(date: IsoDate, interval: Interval, lead: number): Date {
  return new Date(kyivInstant(date, interval.start).getTime() - lead * 60_000);
}

/**
 * Reminders whose moment has come (at most CATCH_UP_MS ago) for outages that have not started yet,
 * for every subqueue and lead time. `days` holds the stored tables; today and tomorrow are enough, since
 * the longest lead is an hour.
 */
export function dueReminders(days: ReadonlyMap<IsoDate, DayHours>, now: Date): DueReminder[] {
  const today = kyivDate(now);
  const due: DueReminder[] = [];
  for (const date of [today, addDays(today, 1)]) {
    const hours = days.get(date);
    if (!hours) continue;
    for (const sq of ALL_SUBQUEUES) {
      for (const interval of intervalsFor(hours, sq)) {
        if (kyivInstant(date, interval.start).getTime() <= now.getTime()) continue; // already started
        for (const lead of LEAD_TIMES) {
          const at = reminderMoment(date, interval, lead);
          const late = now.getTime() - at.getTime();
          if (late >= 0 && late < CATCH_UP_MS) due.push({ sq, date, interval, lead, at });
        }
      }
    }
  }
  return due;
}

/** Quiet hours as minutes since Kyiv midnight; `from > to` wraps past midnight (22:00–07:00). */
export interface QuietHours {
  from: number;
  to: number;
  /** Schedule changes are held back too; without it they always come (the default). */
  changes?: true;
}

/** Quiet hours from the database's three columns. */
export function quietOf(from: number | null, to: number | null, changes: unknown): QuietHours | null {
  if (from === null || to === null) return null;
  return Number(changes) === 1 ? { from, to, changes: true } : { from, to };
}

export function isQuiet(q: QuietHours | null, minute: number): boolean {
  if (!q || q.from === q.to) return false;
  return q.from < q.to ? minute >= q.from && minute < q.to : minute >= q.from || minute < q.to;
}
