// Schedule model (RULES §4.3).

/** A ГПВ subqueue written "3-1": queue 1..6, subqueue 1..2. */
export type SubqueueId = `${number}-${number}`;

export const ALL_SUBQUEUES: SubqueueId[] = [1, 2, 3, 4, 5, 6].flatMap((q) =>
  [1, 2].map((s) => `${q}-${s}` as SubqueueId),
);

export function subqueueId(queue: number, sub: number): SubqueueId {
  if (!(queue >= 1 && queue <= 6)) throw new RangeError(`queue out of range: ${queue}`);
  if (!(sub >= 1 && sub <= 2)) throw new RangeError(`subqueue out of range: ${sub}`);
  return `${queue}-${sub}`;
}

/** Parses "3-1" or "3.1"; returns null for anything else or out of range. */
export function parseSubqueueId(text: string | null | undefined): SubqueueId | null {
  const m = /^(\d)\s*[-.]\s*(\d)$/.exec(text?.trim() ?? '');
  if (!m) return null;
  const q = Number(m[1]);
  const s = Number(m[2]);
  return q >= 1 && q <= 6 && s >= 1 && s <= 2 ? `${q}-${s}` : null;
}

/** Sorts "1-1" < "1-2" < "2-1" … (single digits, so string order is enough). */
export function compareSubqueues(a: SubqueueId, b: SubqueueId): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export const MINUTES_PER_DAY = 24 * 60;

/** An outage interval in minutes since midnight; `end` may be 1440 (24:00). */
export interface Interval {
  start: number;
  end: number;
}

export function interval(start: number, end: number): Interval {
  if (!(start >= 0 && start < MINUTES_PER_DAY)) throw new RangeError(`start out of range: ${start}`);
  if (!(end >= 1 && end <= MINUTES_PER_DAY)) throw new RangeError(`end out of range: ${end}`);
  if (start >= end) throw new RangeError(`empty or reversed interval: ${start}..${end}`);
  return { start, end };
}

export function intervalOf(startH: number, startM: number, endH: number, endM: number): Interval {
  return interval(startH * 60 + startM, endH * 60 + endM);
}

function hhmm(min: number): string {
  return `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;
}

/** "08:00–12:00" with an en dash; 1440 is shown as 24:00. */
export function intervalLabel(i: Interval): string {
  return `${hhmm(i.start)}–${hhmm(i.end)}`;
}

/** Sorts by start and merges intervals that overlap or touch (RULES §4.3). */
export function normalizeIntervals(intervals: readonly Interval[]): Interval[] {
  const sorted = [...intervals].sort((a, b) => a.start - b.start);
  const out: Interval[] = [];
  for (const i of sorted) {
    const last = out[out.length - 1];
    if (last && i.start <= last.end) {
      out[out.length - 1] = { start: last.start, end: Math.max(last.end, i.end) };
    } else {
      out.push({ ...i });
    }
  }
  return out;
}

/** One column of the UZ hours table: a time slot and the subqueues that are off during it. */
export interface Slot {
  interval: Interval;
  subqueues: ReadonlySet<SubqueueId>;
}

/**
 * A published hours table for one date, split per subqueue and normalised.
 * Only subqueues with at least one interval have a key.
 */
export type DayHours = Partial<Record<SubqueueId, Interval[]>>;

export function dayHoursFromSlots(slots: readonly Slot[]): DayHours {
  const raw = new Map<SubqueueId, Interval[]>();
  for (const slot of slots) {
    for (const id of slot.subqueues) {
      let list = raw.get(id);
      if (!list) raw.set(id, (list = []));
      list.push(slot.interval);
    }
  }
  const out: DayHours = {};
  for (const id of [...raw.keys()].sort(compareSubqueues)) out[id] = normalizeIntervals(raw.get(id)!);
  return out;
}

export function intervalsFor(hours: DayHours, id: SubqueueId): Interval[] {
  return hours[id] ?? [];
}

/**
 * Stable text form of a day, used for storage and for change detection:
 * `{"1-1":[[480,540],[960,1260]],"3-1":[[540,750]]}`, keys in subqueue order.
 */
export function encodeDayHours(hours: DayHours): string {
  const ids = (Object.keys(hours) as SubqueueId[]).filter((id) => (hours[id]?.length ?? 0) > 0).sort(compareSubqueues);
  const obj: Record<string, [number, number][]> = {};
  for (const id of ids) obj[id] = hours[id]!.map((i) => [i.start, i.end]);
  return JSON.stringify(obj);
}

export function decodeDayHours(json: string): DayHours {
  const obj = JSON.parse(json) as Record<string, [number, number][]>;
  const out: DayHours = {};
  for (const [key, pairs] of Object.entries(obj)) {
    const id = parseSubqueueId(key);
    if (!id) throw new Error(`bad subqueue key in stored day: ${key}`);
    out[id] = pairs.map(([s, e]) => interval(s, e));
  }
  return out;
}

/** A Kyiv calendar date, "2026-11-30". */
export type IsoDate = string;

/**
 * Result of reading the source page.
 * `days` maps each date shown on the page to its hours table, or to null when the date
 * is shown without one (= not published, RULES §4.3).
 */
export interface ParsedPage {
  days: Map<IsoDate, DayHours | null>;
  subqueues: SubqueueId[];
  /** Normalised article text; its hash detects "nothing changed" cheaply. */
  text: string;
  /** Assumptions the parser had to make, e.g. a bare queue number (RULES §4.2). Logged, never shown. */
  notes: string[];
}

/** Why a check failed. Every kind keeps the stored schedule and sends no notifications (RULES §4.4). */
export class SourceError extends Error {
  constructor(
    readonly kind: 'network' | 'http' | 'parse',
    message: string,
  ) {
    super(message);
    this.name = 'SourceError';
  }
}
