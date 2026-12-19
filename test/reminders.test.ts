// Reminders before an outage (RULES §5.8): what is due now.

import { describe, expect, it } from 'vitest';
import { kyivInstant } from '../src/dates';
import { interval, type DayHours, type Interval } from '../src/model';
import { dueReminders, isQuiet, parseLead, reminderMoment } from '../src/schedule/reminders';

const dec1 = '2026-12-01';
const dec2 = '2026-12-02';
const at = (h: number, m: number, date = dec1) =>
  new Date(`${date}T${String(h - 2).padStart(2, '0')}:${String(m).padStart(2, '0')}:00Z`);
const i = (s: number, e: number) => interval(s * 60, e * 60);
const days = (...entries: [string, Interval[]][]) =>
  new Map<string, DayHours>(entries.map(([d, list]) => [d, { '3-1': list }]));

const due = (d: Map<string, DayHours>, now: Date) =>
  dueReminders(d, now).map((r) => `${r.sq} ${r.date} ${r.interval.start} -${r.lead}`);

describe('reminders', () => {
  it('the moment is start minus lead', () => {
    expect(reminderMoment(dec1, i(8, 12), 15)).toEqual(at(7, 45));
    expect(reminderMoment(dec1, i(8, 12), 30)).toEqual(at(7, 30));
  });

  it('midnight start reminds the evening before', () => {
    expect(reminderMoment(dec2, interval(0, 120), 30)).toEqual(at(23, 30, dec1));
    expect(due(days([dec2, [interval(0, 120)]]), at(23, 30, dec1))).toEqual(['3-1 2026-12-02 0 -30']);
  });

  it('each lead time is due at its own minute', () => {
    const d = days([dec1, [i(8, 12), i(18, 20)]]);
    expect(due(d, at(7, 0))).toEqual(['3-1 2026-12-01 480 -60']);
    expect(due(d, at(7, 30))).toEqual(['3-1 2026-12-01 480 -30']);
    expect(due(d, at(7, 45))).toEqual(['3-1 2026-12-01 480 -15']); // the 07:30 one is 15 min old by now
    expect(due(d, at(7, 50))).toEqual(['3-1 2026-12-01 480 -10', '3-1 2026-12-01 480 -15']);
    expect(due(d, at(6, 59))).toEqual([]);
  });

  it('a late cron still sends within the catch-up window, never after the start', () => {
    const d = days([dec1, [i(8, 12)]]);
    expect(due(d, at(7, 54))).toContain('3-1 2026-12-01 480 -15'); // 9 min late
    expect(due(d, at(7, 56))).not.toContain('3-1 2026-12-01 480 -30'); // 26 min late
    expect(due(d, at(8, 0))).toEqual([]); // the outage has started
  });

  it('other subqueues and unpublished dates have none', () => {
    expect(dueReminders(new Map([[dec1, { '5-2': [i(8, 12)] }]]), at(7, 45)).map((r) => r.sq)).toEqual(['5-2']);
    expect(due(new Map(), at(7, 45))).toEqual([]);
  });

  it('kyivInstant follows summer time', () => {
    expect(kyivInstant('2026-07-01', 480).toISOString()).toBe('2026-07-01T05:00:00.000Z');
    expect(kyivInstant('2026-12-01', 480).toISOString()).toBe('2026-12-01T06:00:00.000Z');
    expect(kyivInstant('2026-12-01', 1440).toISOString()).toBe('2026-12-01T22:00:00.000Z');
  });

  it('lead values', () => {
    expect(parseLead('15')).toBe(15);
    expect(parseLead('0')).toBe(0);
    expect(parseLead('20')).toBeNull();
    expect(parseLead(null)).toBeNull();
  });

  it('quiet hours, including past midnight', () => {
    const night = { from: 22 * 60, to: 7 * 60 };
    expect(isQuiet(night, 23 * 60)).toBe(true);
    expect(isQuiet(night, 6 * 60 + 59)).toBe(true);
    expect(isQuiet(night, 7 * 60)).toBe(false);
    expect(isQuiet({ from: 60, to: 300 }, 120)).toBe(true);
    expect(isQuiet(null, 120)).toBe(false);
  });
});
