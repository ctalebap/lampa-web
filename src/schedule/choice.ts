// Which day and interval the first page leads with (RULES §5.3).
// Pure: runs in the Worker for the first render and in the browser as time passes.

import { addDays, kyivDate, kyivMinuteOfDay } from '../dates';
import { interval, type Interval, type IsoDate, type SubqueueId } from '../model';

/** What /api/schedule/:sq returns and the page embeds. Only published dates are in `days`. */
export interface ScheduleData {
  subqueue: SubqueueId;
  /** Published dates around today → [start, end] pairs for this subqueue; [] = no outages. */
  days: Record<IsoDate, [number, number][]>;
  /** Last successful check, ISO instant. */
  fetchedAt: string | null;
  /** Last attempt, ISO instant. */
  checkedAt: string | null;
  /** Null when the last attempt succeeded. */
  error: 'network' | 'http' | 'parse' | null;
}

export type Content =
  | { kind: 'outage'; date: IsoDate; interval: Interval; laterCount: number; isCurrent: boolean }
  | { kind: 'noOutages'; date: IsoDate }
  | { kind: 'noMoreToday'; date: IsoDate }
  | { kind: 'notPublished'; date: IsoDate }
  | { kind: 'couldntCheck'; date: IsoDate }
  | { kind: 'checking'; date: IsoDate };

export interface Choice {
  content: Content;
  /** Last successful check, set only while the last attempt failed, that check is over 30 min old, and stored data is shown. */
  staleSince: string | null;
}

/** The intervals of a date, or null when it is not published. */
export function intervalsOn(data: ScheduleData, date: IsoDate): Interval[] | null {
  const pairs = data.days[date];
  return pairs ? pairs.map(([s, e]) => interval(s, e)) : null;
}

/**
 * How old the last good check may be before a failed one is shown. The site checks every 5 minutes, so one
 * failed check between good ones is not news: the UZ site refuses a request now and then (SPEC §4).
 */
export const STALE_AFTER_MS = 30 * 60_000;

export function choose(data: ScheduleData, now: Date): Choice {
  const today = kyivDate(now);
  if (!data.fetchedAt) {
    return { content: { kind: data.error ? 'couldntCheck' : 'checking', date: today }, staleSince: null };
  }
  const stale = data.error !== null && now.getTime() - Date.parse(data.fetchedAt) > STALE_AFTER_MS;
  return { content: contentFor(data, now), staleSince: stale ? data.fetchedAt : null };
}

/** The day the page leads with: today, or tomorrow once today has nothing left and tomorrow is published. */
export function chosenDay(data: ScheduleData, now: Date): { date: IsoDate; intervals: Interval[] | null } {
  const today = kyivDate(now);
  const nowMin = kyivMinuteOfDay(now);
  const todays = intervalsOn(data, today);
  const todayHasMore = todays !== null && todays.some((i) => i.end > nowMin);
  if (!todayHasMore) {
    const tomorrow = addDays(today, 1);
    const tomorrows = intervalsOn(data, tomorrow);
    if (tomorrows !== null) return { date: tomorrow, intervals: tomorrows };
  }
  return { date: today, intervals: todays };
}

function contentFor(data: ScheduleData, now: Date): Content {
  const { date, intervals } = chosenDay(data, now);
  if (intervals === null) return { kind: 'notPublished', date };
  if (intervals.length === 0) return { kind: 'noOutages', date };
  const nowMin = date === kyivDate(now) ? kyivMinuteOfDay(now) : -1;
  const current = intervals.find((i) => i.start <= nowMin && nowMin < i.end);
  const shown = current ?? intervals.find((i) => i.start > nowMin);
  if (!shown) return { kind: 'noMoreToday', date };
  return {
    kind: 'outage',
    date,
    interval: shown,
    laterCount: intervals.filter((i) => i.start > shown.start).length,
    isCurrent: current !== undefined,
  };
}
