// Change detection (RULES §5.7).

import { describe, expect, it } from 'vitest';
import type { DayChange } from '../src/history/poll';
import { poll } from '../src/history/poll';
import { interval, intervalOf, type DayHours, type Interval, type SubqueueId } from '../src/model';
import { compare, diffForSubqueue } from '../src/schedule/diff';
import { MemoryStore } from './memoryStore';
import { fixture } from './samples';

const nov30 = '2026-11-30';
const dec1 = '2026-12-01';
const at = (h: number, m: number, date = nov30) =>
  new Date(`${date}T${String(h - 2).padStart(2, '0')}:${String(m).padStart(2, '0')}:00Z`);
const i = (s: number, e: number) => interval(s * 60, e * 60);
const hours = (list: Interval[], sq: SubqueueId = '3-1'): DayHours => ({ [sq]: list });

const added = (x: Interval) => ({ kind: 'added', interval: x });
const cancelled = (x: Interval) => ({ kind: 'cancelled', interval: x });
const changed = (o: Interval, n: Interval) => ({ kind: 'changed', old: o, new: n });

/** One date's table went from `before` to `after` (null before = first publication). */
const change = (date: string, before: Interval[] | null, after: Interval[], sq: SubqueueId = '3-1'): DayChange => ({
  date,
  before: before ? hours(before, sq) : null,
  after: hours(after, sq),
});

const diff = (changes: DayChange[], now = at(6, 0), sq: SubqueueId = '3-1') => diffForSubqueue(changes, sq, now);

describe('ScheduleDiff', () => {
  it('added interval', () => {
    expect(diff([change(nov30, [i(8, 12)], [i(8, 12), i(14, 16)])])).toEqual([{ date: nov30, changes: [added(i(14, 16))] }]);
  });

  it('cancelled interval', () => {
    expect(diff([change(nov30, [i(8, 12), i(14, 16)], [i(14, 16)])])).toEqual([{ date: nov30, changes: [cancelled(i(8, 12))] }]);
  });

  it('shifted interval is one change', () => {
    expect(diff([change(nov30, [i(8, 12)], [i(9, 13)])])).toEqual([{ date: nov30, changes: [changed(i(8, 12), i(9, 13))] }]);
  });

  it('split pairs the larger overlap and adds the rest', () => {
    expect(compare([i(8, 16)], [i(8, 10), i(12, 16)])).toEqual([changed(i(8, 16), i(12, 16)), added(i(8, 10))]);
  });

  it('merge pairs the larger overlap and cancels the rest', () => {
    expect(compare([i(8, 10), i(12, 16)], [i(8, 16)])).toEqual([changed(i(12, 16), i(8, 16)), cancelled(i(8, 10))]);
  });

  it('non-overlapping replacement is cancel plus add', () => {
    expect(compare([i(8, 10)], [i(18, 20)])).toEqual([cancelled(i(8, 10)), added(i(18, 20))]);
  });

  it('identical intervals produce nothing', () => {
    expect(compare([i(8, 12), i(14, 16)], [i(8, 12), i(14, 16)])).toEqual([]);
  });

  it('past dates are ignored', () => {
    expect(diff([change(nov30, [i(8, 12)], [i(9, 13)])], at(6, 0, dec1))).toEqual([]);
  });

  it('intervals that already ended are ignored', () => {
    // At 11:00 the cancelled 08–10 is over; the 14–16 shift still matters.
    expect(diff([change(nov30, [i(8, 10), i(14, 16)], [i(14, 17)])], at(11, 0))).toEqual([
      { date: nov30, changes: [changed(i(14, 16), i(14, 17))] },
    ]);
  });

  it('an interval in progress that changes is still reported', () => {
    expect(diff([change(nov30, [i(8, 12)], [i(8, 10)])], at(11, 0))).toEqual([
      { date: nov30, changes: [changed(i(8, 12), i(8, 10))] },
    ]);
  });

  it('first publication of a date adds every interval', () => {
    expect(diff([change(dec1, null, [i(9, 13), i(18, 20)])])).toEqual([
      { date: dec1, changes: [added(i(9, 13)), added(i(18, 20))] },
    ]);
  });

  it('first publication with no intervals is silent', () => {
    expect(diff([change(dec1, null, [])])).toEqual([]);
  });

  it('other subqueues do not count', () => {
    expect(diff([change(nov30, [i(8, 12)], [i(9, 13)], '5-2')])).toEqual([]);
  });

  it('several dates give one entry each, in date order', () => {
    expect(diff([change(dec1, [i(8, 12)], [i(8, 12), i(20, 22)]), change(nov30, [i(8, 12)], [i(9, 12)])])).toEqual([
      { date: nov30, changes: [changed(i(8, 12), i(9, 12))] },
      { date: dec1, changes: [added(i(20, 22))] },
    ]);
  });

  it('rollover sequence notifies only the new day for 3-1', async () => {
    // RULES §9: morning → 17:00 → 21:50 fixtures, through the real poller.
    const store = new MemoryStore();
    const steps: [string, Date][] = [
      ['uz_622320_2026-11-30.html', at(9, 0)],
      ['uz_622320_2026-11-30_hours.html', at(17, 0)],
      ['uz_622320_2026-12-01_hours.html', at(21, 50)],
    ];
    const notified = [];
    for (const [file, now] of steps) {
      const download = async () => ({ kind: 'page' as const, html: fixture(file), etag: null, lastModified: null });
      const r = await poll({ store, download, now, log: () => {} });
      if (!r.ok) throw r.error;
      notified.push(r.baseline ? [] : diffForSubqueue(r.changes, '3-1', now));
    }
    expect(notified[0]).toEqual([]);
    expect(notified[1]).toEqual([]);
    expect(notified[2]).toEqual([{ date: dec1, changes: [added(intervalOf(9, 0, 12, 30))] }]);
  });
});
