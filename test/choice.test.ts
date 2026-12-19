// Which day and interval the page leads with (RULES §5.3, §5.4).

import { describe, expect, it } from 'vitest';
import { choose, type ScheduleData } from '../src/schedule/choice';
import { dayHoursFromSlots, intervalOf, intervalsFor, type Interval } from '../src/model';
import { Texts, UK } from '../src/text';
import { SAMPLE_2026_11_30 } from './samples';

const nov30 = '2026-11-30';
const dec1 = '2026-12-01';

/** Kyiv is UTC+2 in winter. */
const at = (hh: number, mm: number, date = nov30) =>
  new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1, Number(date.slice(8, 10)), hh - 2, mm));

const pairs = (list: Interval[]) => list.map((i) => [i.start, i.end] as [number, number]);

function data(days: Record<string, Interval[]>, error = false): ScheduleData {
  return {
    subqueue: '3-1',
    days: Object.fromEntries(Object.entries(days).map(([d, list]) => [d, pairs(list)])),
    fetchedAt: at(8, 0).toISOString(),
    checkedAt: (error ? at(9, 0) : at(8, 0)).toISOString(),
    error: error ? 'network' : null,
  };
}

const i8to12 = intervalOf(8, 0, 12, 0);
const i14to16 = intervalOf(14, 0, 16, 0);
const i18to20 = intervalOf(18, 0, 20, 0);
const content = (d: ScheduleData, now: Date) => choose(d, now).content;

describe('choose', () => {
  it('current interval with later ones', () => {
    const d = data({ [nov30]: [i8to12, i14to16, i18to20] });
    expect(content(d, at(9, 0))).toEqual({ kind: 'outage', date: nov30, interval: i8to12, laterCount: 2, isCurrent: true });
  });

  it('next interval when between intervals', () => {
    const d = data({ [nov30]: [i8to12, i14to16, i18to20] });
    expect(content(d, at(12, 0))).toEqual({ kind: 'outage', date: nov30, interval: i14to16, laterCount: 1, isCurrent: false });
    expect(content(d, at(7, 0))).toEqual({ kind: 'outage', date: nov30, interval: i8to12, laterCount: 2, isCurrent: false });
  });

  it('single interval has no plus', () => {
    const d = data({ [nov30]: [i18to20] });
    expect(content(d, at(10, 0))).toEqual({ kind: 'outage', date: nov30, interval: i18to20, laterCount: 0, isCurrent: false });
  });

  it('all past and tomorrow not published', () => {
    expect(content(data({ [nov30]: [i8to12] }), at(12, 0))).toEqual({ kind: 'noMoreToday', date: nov30 });
  });

  it('all past switches to published tomorrow', () => {
    const d = data({ [nov30]: [i8to12], [dec1]: [i14to16, i18to20] });
    expect(content(d, at(21, 51))).toEqual({ kind: 'outage', date: dec1, interval: i14to16, laterCount: 1, isCurrent: false });
  });

  it('tomorrow published empty shows no outages for tomorrow', () => {
    expect(content(data({ [nov30]: [i8to12], [dec1]: [] }), at(13, 0))).toEqual({ kind: 'noOutages', date: dec1 });
  });

  it('zero intervals today, tomorrow unknown', () => {
    expect(content(data({ [nov30]: [] }), at(10, 0))).toEqual({ kind: 'noOutages', date: nov30 });
  });

  it('today not published', () => {
    expect(content(data({ '2026-11-29': [i8to12] }), at(10, 0))).toEqual({ kind: 'notPublished', date: nov30 });
  });

  it('error with stored data keeps content and marks it stale', () => {
    const c = choose(data({ [nov30]: [i14to16] }, true), at(10, 0));
    expect(c.content).toEqual({ kind: 'outage', date: nov30, interval: i14to16, laterCount: 0, isCurrent: false });
    expect(c.staleSince).toBe(at(8, 0).toISOString());
  });

  it('no data states', () => {
    const none: ScheduleData = { subqueue: '3-1', days: {}, fetchedAt: null, checkedAt: null, error: null };
    expect(content(none, at(10, 0))).toEqual({ kind: 'checking', date: nov30 });
    const failed = choose({ ...none, checkedAt: at(9, 0).toISOString(), error: 'network' }, at(10, 0));
    expect(failed).toEqual({ content: { kind: 'couldntCheck', date: nov30 }, staleSince: null });
  });

  it('acceptance: 17:00 page, subqueue 5-2 at 10:00', () => {
    // RULES §11: "08:00–11:30 · 3 год 30 хв · +1"
    const hours = dayHoursFromSlots(SAMPLE_2026_11_30);
    const d: ScheduleData = { ...data({}), subqueue: '5-2', days: { [nov30]: pairs(intervalsFor(hours, '5-2')) } };
    const c = content(d, at(10, 0));
    if (c.kind !== 'outage') throw new Error(c.kind);
    expect(new Texts(UK).intervalLine(c.interval, c.laterCount)).toBe('08:00–11:30 · 3 год 30 хв · +1');
    // And 3-1 that evening shows "Відключень немає".
    const d31: ScheduleData = { ...d, subqueue: '3-1', days: { [nov30]: pairs(intervalsFor(hours, '3-1')) } };
    expect(content(d31, at(17, 0))).toEqual({ kind: 'noOutages', date: nov30 });
  });
});

describe('texts', () => {
  const t = new Texts(UK);
  it('durations and headers', () => {
    expect(t.duration(240)).toBe('4 год');
    expect(t.duration(90)).toBe('1 год 30 хв');
    expect(t.duration(30)).toBe('30 хв');
    expect(t.header(nov30)).toBe('Пн 30.11');
    expect(t.header('2026-12-06')).toBe('Нд 06.12');
  });

  it('check time is the time today, else date and time', () => {
    expect(t.checkTime(at(9, 15).toISOString(), at(12, 0))).toBe('09:15');
    expect(t.checkTime(at(23, 50).toISOString(), at(0, 10, dec1))).toBe('30.11 23:50');
  });
});
