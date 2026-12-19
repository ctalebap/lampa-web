// Change detection (RULES §5.7).

import { kyivDate, kyivMinuteOfDay } from '../dates';
import { intervalsFor, type Interval, type IsoDate, type SubqueueId } from '../model';
import type { DayChange } from '../history/poll';

/** One change to one interval of a subqueue. */
export type Change =
  | { kind: 'added'; interval: Interval }
  | { kind: 'cancelled'; interval: Interval }
  | { kind: 'changed'; old: Interval; new: Interval };

/** All changes for one date: one notification. */
export interface DayChanges {
  date: IsoDate;
  changes: Change[];
}

function sortKey(c: Change): number {
  return c.kind === 'changed' ? Math.min(c.old.start, c.new.start) : c.interval.start;
}

const same = (a: Interval, b: Interval) => a.start === b.start && a.end === b.end;

/**
 * Pairs overlapping intervals, largest overlap first (ties: earlier start).
 * A pair with different bounds is changed; unpaired new ones are added, unpaired old ones cancelled.
 */
export function compare(before: readonly Interval[], after: readonly Interval[]): Change[] {
  const candidates: { o: number; n: number; overlap: number }[] = [];
  before.forEach((a, o) =>
    after.forEach((b, n) => {
      const overlap = Math.min(a.end, b.end) - Math.max(a.start, b.start);
      if (overlap > 0) candidates.push({ o, n, overlap });
    }),
  );
  candidates.sort((x, y) => y.overlap - x.overlap || before[x.o]!.start - before[y.o]!.start || after[x.n]!.start - after[y.n]!.start);

  const pairedOld = new Array<boolean>(before.length).fill(false);
  const pairedNew = new Array<boolean>(after.length).fill(false);
  const changes: Change[] = [];
  for (const c of candidates) {
    if (pairedOld[c.o] || pairedNew[c.n]) continue;
    pairedOld[c.o] = true;
    pairedNew[c.n] = true;
    if (!same(before[c.o]!, after[c.n]!)) changes.push({ kind: 'changed', old: before[c.o]!, new: after[c.n]! });
  }
  before.forEach((i, k) => pairedOld[k] || changes.push({ kind: 'cancelled', interval: i }));
  after.forEach((i, k) => pairedNew[k] || changes.push({ kind: 'added', interval: i }));
  // Array.sort is stable: on equal start, "changed" lines stay before "cancelled" and "added".
  return changes.sort((a, b) => sortKey(a) - sortKey(b));
}

/**
 * The changes one successful check brought for `sq`. `changes` holds only the dates whose table is new or
 * different, so a date that left the page is never a cancellation. A date published for the first time
 * compares against nothing: every interval is "added", and an empty first table says nothing.
 * Past dates and intervals that already ended are left out; a changed pair counts unless both ended.
 */
export function diffForSubqueue(changes: readonly DayChange[], sq: SubqueueId, now: Date): DayChanges[] {
  const today = kyivDate(now);
  const nowMin = kyivMinuteOfDay(now);
  return [...changes]
    .filter((c) => c.date >= today)
    .sort((a, b) => (a.date < b.date ? -1 : 1))
    .flatMap(({ date, before, after }) => {
      const ended = (i: Interval) => date === today && i.end <= nowMin;
      const list = compare(before ? intervalsFor(before, sq) : [], intervalsFor(after, sq)).filter((c) =>
        c.kind === 'changed' ? !(ended(c.old) && ended(c.new)) : !ended(c.interval),
      );
      return list.length > 0 ? [{ date, changes: list }] : [];
    });
}
