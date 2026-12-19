import type { IsoDate } from './model';

export const KYIV_ZONE = 'Europe/Kyiv';

/** The Kyiv calendar date of an instant. */
export function kyivDate(instant: Date): IsoDate {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: KYIV_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(instant);
  const get = (type: string) => parts.find((p) => p.type === type)!.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** "2026-11-30" for a valid date, null for one that does not exist (31 November). */
export function isoDate(year: number, month: number, day: number): IsoDate | null {
  const d = new Date(Date.UTC(year, month - 1, day));
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) return null;
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function toUtcMs(date: IsoDate): number {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d);
}

/** Whole days from `a` to `b` (negative when `b` is earlier). */
export function daysBetween(a: IsoDate, b: IsoDate): number {
  return Math.round((toUtcMs(b) - toUtcMs(a)) / 86_400_000);
}

export function yearOf(date: IsoDate): number {
  return Number(date.slice(0, 4));
}

export function addDays(date: IsoDate, days: number): IsoDate {
  const d = new Date(toUtcMs(date) + days * 86_400_000);
  return d.toISOString().slice(0, 10);
}

/** Monday = 0 … Sunday = 6. */
export function weekdayIndex(date: IsoDate): number {
  return (new Date(toUtcMs(date)).getUTCDay() + 6) % 7;
}

/** "30.11". */
export function dayMonth(date: IsoDate): string {
  return `${date.slice(8, 10)}.${date.slice(5, 7)}`;
}

function kyivParts(instant: Date): { hour: number; minute: number } {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: KYIV_ZONE,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(instant);
  const get = (type: string) => Number(parts.find((p) => p.type === type)!.value);
  return { hour: get('hour'), minute: get('minute') };
}

/** Minutes since Kyiv midnight, 0..1439. */
export function kyivMinuteOfDay(instant: Date): number {
  const { hour, minute } = kyivParts(instant);
  return hour * 60 + minute;
}

/** "09:15" in Kyiv time. */
export function kyivHhmm(instant: Date): string {
  const { hour, minute } = kyivParts(instant);
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

/** Minutes Kyiv is ahead of UTC at an instant (120 in winter, 180 in summer). */
function kyivOffsetMinutes(instant: Date): number {
  const name = new Intl.DateTimeFormat('en-US', { timeZone: KYIV_ZONE, timeZoneName: 'shortOffset' })
    .formatToParts(instant)
    .find((p) => p.type === 'timeZoneName')!.value; // "GMT+2", "GMT+3"
  const m = /GMT([+-])(\d{1,2})(?::(\d{2}))?/.exec(name);
  if (!m) return 0;
  const minutes = Number(m[2]) * 60 + Number(m[3] ?? 0);
  return m[1] === '-' ? -minutes : minutes;
}

/** The instant of `minute` minutes after Kyiv midnight on `date` (1440 = the next midnight). */
export function kyivInstant(date: IsoDate, minute: number): Date {
  const wall = toUtcMs(date) + minute * 60_000;
  let at = wall - kyivOffsetMinutes(new Date(wall)) * 60_000;
  // Near a DST switch the first guess can use the other offset; one more step settles it.
  at = wall - kyivOffsetMinutes(new Date(at)) * 60_000;
  return new Date(at);
}
