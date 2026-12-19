// The old UZ page parser (RULES §4.2). Formats only accumulate:
// a new page form adds a fixture and a test here, and nothing is removed.

import { describe, expect, it } from 'vitest';
import { parseDate, parseSlotTime, parseSubqueues, parseUzPage } from '../src/parser/uzPage';
import { ALL_SUBQUEUES, SourceError, dayHoursFromSlots, intervalOf, intervalsFor, type SubqueueId } from '../src/model';
import { SAMPLE_2026_11_30, SAMPLE_2026_12_01, fixture } from './samples';

const nov30 = '2026-11-30';
const dec1 = '2026-12-01';

function expectParseError(fn: () => unknown) {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(SourceError);
    expect((e as SourceError).kind).toBe('parse');
    return;
  }
  throw new Error('expected a parse error');
}

describe('real pages', () => {
  it('morning page has the date but no hours table', () => {
    const page = parseUzPage(fixture('uz_622320_2026-11-30.html'), nov30);
    expect([...page.days.keys()]).toEqual([nov30]);
    expect(page.days.get(nov30)).toBeNull();
    expect(page.subqueues).toEqual(ALL_SUBQUEUES);
  });

  it('17:00 page matches the 30 November table', () => {
    const page = parseUzPage(fixture('uz_622320_2026-11-30_hours.html'), nov30);
    expect([...page.days.keys()]).toEqual([nov30]);
    const hours = page.days.get(nov30)!;
    expect(hours).toEqual(dayHoursFromSlots(SAMPLE_2026_11_30));
    expect(intervalsFor(hours, '3-1')).toEqual([]);
    expect(page.subqueues).toHaveLength(12);
    expect(page.notes).toEqual([]);
  });

  it('next-day page with upper-case date matches the 1 December table', () => {
    const page = parseUzPage(fixture('uz_622320_2026-12-01_hours.html'), nov30);
    expect([...page.days.keys()]).toEqual([dec1]);
    const hours = page.days.get(dec1)!;
    expect(hours).toEqual(dayHoursFromSlots(SAMPLE_2026_12_01));
    expect(intervalsFor(hours, '3-1')).toEqual([intervalOf(9, 0, 12, 30)]);
    // 16:00–19:30 and 19:30–21:00 merge for 1-1 and 1-2.
    expect(intervalsFor(hours, '1-1')).toEqual([intervalOf(8, 0, 9, 0), intervalOf(16, 0, 21, 0)]);
  });

  it('page text changes when the hours table appears', () => {
    const a = parseUzPage(fixture('uz_622320_2026-11-30.html'), nov30).text;
    const b = parseUzPage(fixture('uz_622320_2026-11-30_hours.html'), nov30).text;
    expect(a).not.toBe('');
    expect(a).not.toBe(b);
  });

  /** The live page of 2026-12-02 ~15:00: the 20:00–21:00 cell is blank. */
  it('fixture with a blank slot', () => {
    const dec2 = '2026-12-02';
    const parsed = parseUzPage(fixture('uz_622320_2026-12-02_empty_cell.html'), dec2);
    const hours = parsed.days.get(dec2)!;
    expect(intervalsFor(hours, '1-2')).toEqual([intervalOf(8, 0, 9, 30)]);
    expect(intervalsFor(hours, '2-1')).toEqual([intervalOf(8, 0, 9, 30), intervalOf(16, 30, 20, 0)]);
    expect(intervalsFor(hours, '5-2')).toEqual([intervalOf(15, 0, 16, 30)]);
    expect(intervalsFor(hours, '3-1')).toEqual([]);
    expect(parsed.notes.some((n) => n.includes('empty subqueue cell'))).toBe(true);
  });

  /** The live page of 2026-12-04: the date is written "04ГРУДНЯ", day and month joined. */
  it('fixture with the day and month joined', () => {
    const dec4 = '2026-12-04';
    const parsed = parseUzPage(fixture('uz_622320_2026-12-04_joined_date.html'), dec4);
    expect([...parsed.days.keys()]).toEqual([dec4]);
    const hours = parsed.days.get(dec4)!;
    expect(intervalsFor(hours, '6-1')).toEqual([intervalOf(9, 15, 10, 30), intervalOf(17, 30, 21, 0)]);
    expect(intervalsFor(hours, '3-1')).toEqual([intervalOf(10, 30, 14, 0)]);
    expect(intervalsFor(hours, '5-1')).toEqual([intervalOf(14, 0, 17, 30)]);
    expect(intervalsFor(hours, '1-1')).toEqual([intervalOf(17, 30, 21, 0)]);
    expect(intervalsFor(hours, '1-2')).toEqual([]);
    expect(parsed.subqueues).toHaveLength(12);
  });

  /** The live page of 2026-12-09 ~22:45: today and tomorrow on one page, each date followed by its own table. */
  it('fixture with two dates', () => {
    const dec9 = '2026-12-09';
    const dec10 = '2026-12-10';
    const parsed = parseUzPage(fixture('uz_622320_2026-12-09_two_dates.html'), dec9);
    expect([...parsed.days.keys()]).toEqual([dec9, dec10]);

    const today = parsed.days.get(dec9)!;
    expect(intervalsFor(today, '1-2')).toEqual([intervalOf(7, 0, 10, 0)]); // 07-08 and 08-10 merged
    expect(intervalsFor(today, '2-1')).toEqual([intervalOf(8, 0, 10, 0), intervalOf(16, 30, 20, 0)]);
    expect(intervalsFor(today, '3-1')).toEqual([intervalOf(16, 30, 20, 0)]);
    expect(intervalsFor(today, '4-2')).toEqual([intervalOf(10, 0, 13, 0), intervalOf(20, 0, 24, 0)]);
    expect(intervalsFor(today, '6-1')).toEqual([intervalOf(13, 0, 16, 30)]);
    expect(intervalsFor(today, '3-2')).toEqual([]);

    const tomorrow = parsed.days.get(dec10)!;
    expect(intervalsFor(tomorrow, '4-1')).toEqual([intervalOf(6, 0, 10, 0), intervalOf(17, 0, 20, 0)]);
    expect(intervalsFor(tomorrow, '3-1')).toEqual([intervalOf(17, 0, 20, 0)]);
    expect(intervalsFor(tomorrow, '6-2')).toEqual([intervalOf(10, 0, 13, 30)]);
    expect(intervalsFor(tomorrow, '6-1')).toEqual([]);
    expect(parsed.subqueues).toHaveLength(12);
  });

  // The live page of 2026-12-15: one slot reads "2(12,2)", the comma between 1 and 2 left out.
  it('fixture with joined subqueue numbers', () => {
    const dec15 = '2026-12-15';
    const parsed = parseUzPage(fixture('uz_622320_2026-12-15_joined_subqueues.html'), dec15);
    expect([...parsed.days.keys()]).toEqual([dec15]);
    const hours = parsed.days.get(dec15)!;
    expect(intervalsFor(hours, '2-1')).toEqual([intervalOf(9, 0, 10, 30), intervalOf(19, 30, 23, 0)]);
    expect(intervalsFor(hours, '2-2')).toEqual([intervalOf(9, 0, 12, 30), intervalOf(19, 30, 20, 0)]);
    expect(intervalsFor(hours, '3-1')).toEqual([intervalOf(9, 0, 12, 30), intervalOf(23, 0, 24, 0)]);
    expect(parsed.notes).toContain('joined subqueues "12" in queue 2 read as 1 and 2');
    expect(parsed.subqueues).toHaveLength(12);
  });

  // The live page of 2026-12-11: one slot's time cell holds only "07-15", and that slot is "Без ГПВ".
  it('fixture with a single-time slot', () => {
    const dec11 = '2026-12-11';
    const parsed = parseUzPage(fixture('uz_622320_2026-12-11_single_time.html'), dec11);
    expect([...parsed.days.keys()]).toEqual([dec11]);
    const hours = parsed.days.get(dec11)!;
    expect(intervalsFor(hours, '4-1')).toEqual([intervalOf(6, 30, 7, 0), intervalOf(14, 0, 17, 30)]);
    expect(intervalsFor(hours, '6-1')).toEqual([intervalOf(7, 0, 10, 30), intervalOf(17, 30, 20, 0)]); // 07-07:15 merged
    expect(intervalsFor(hours, '5-1')).toEqual([intervalOf(7, 0, 10, 30), intervalOf(14, 0, 17, 30)]);
    expect(intervalsFor(hours, '5-2')).toEqual([intervalOf(7, 0, 10, 30)]);
    expect(intervalsFor(hours, '2-2')).toEqual([intervalOf(10, 30, 14, 0)]);
    expect(intervalsFor(hours, '1-1')).toEqual([intervalOf(17, 30, 20, 0)]);
    expect(intervalsFor(hours, '1-2')).toEqual([]);
    expect(intervalsFor(hours, '3-1')).toEqual([]);
    expect(parsed.notes.some((n) => n.includes('07-15'))).toBe(true);
    expect(parsed.subqueues).toHaveLength(12);
  });

  it('a slot without a full time range is skipped only when it has no outages', () => {
    const ok = page('30 листопада', hoursTable(['08-00 12-00', '12-00'], ['3(1)', 'Без ГПВ']));
    expect(intervalsFor(parseUzPage(ok, nov30).days.get(nov30)!, '3-1')).toEqual([intervalOf(8, 0, 12, 0)]);
    expectParseError(() => parseUzPage(page('30 листопада', hoursTable(['08-00 12-00', '12-00'], ['3(1)', '3(2)'])), nov30));
  });
});

describe('dates', () => {
  it('infers the year around the new year', () => {
    expect(parseDate('30 листопада', nov30)).toBe(nov30);
    expect(parseDate('01 грудня', nov30)).toBe(dec1);
    expect(parseDate('1 січня', '2026-12-31')).toBe('2027-01-01');
    expect(parseDate('31 грудня', '2027-01-01')).toBe('2026-12-31');
    expect(parseDate('інформація про графіки', nov30)).toBeNull();
  });

  it('accepts every hand-edited spelling seen or expected', () => {
    const dec4 = '2026-12-04';
    expect(parseDate('04грудня', nov30)).toBe(dec4);
    expect(parseDate('04 грудня 2026', nov30)).toBe(dec4);
    expect(parseDate('04 грудня 2026 р.', nov30)).toBe(dec4);
    expect(parseDate('04 грудня 2026 року', nov30)).toBe(dec4);
    expect(parseDate('04 грудня.', nov30)).toBe(dec4);
    expect(parseDate('04 грудня відключень не буде', nov30)).toBeNull();
  });
});

describe('cells', () => {
  it('slot times accept dashes, colons and end of day', () => {
    expect(parseSlotTime('08-00 11-30')).toEqual(intervalOf(8, 0, 11, 30));
    expect(parseSlotTime('08:00 – 11:30')).toEqual(intervalOf(8, 0, 11, 30));
    expect(parseSlotTime('00-00 08-00')).toEqual(intervalOf(0, 0, 8, 0));
    expect(parseSlotTime('21-00 24-00')).toEqual(intervalOf(21, 0, 24, 0));
    expect(parseSlotTime('21-00 00-00')).toEqual(intervalOf(21, 0, 24, 0));
  });

  it.each(['08-00', '08-00 09-00 10-00', '11-30 08-00', '08-75 09-00', '24-00 24-00'])(
    'bad slot time %j is a parse error',
    (text) => expectParseError(() => parseSlotTime(text)),
  );

  it('subqueue cells', () => {
    const notes: string[] = [];
    expect(parseSubqueues('Без ГПВ')).toEqual(new Set());
    expect(parseSubqueues('без  ГПВ')).toEqual(new Set());
    expect(parseSubqueues('5(1,2) 6(1)')).toEqual(new Set<SubqueueId>(['5-1', '5-2', '6-1']));
    expect(parseSubqueues('5', notes)).toEqual(new Set<SubqueueId>(['5-1', '5-2']));
    expect(notes).toHaveLength(1);
  });

  it('a missing comma between the halves still reads both (2026-12-15)', () => {
    const notes: string[] = [];
    expect(parseSubqueues('1(1,2) 2(12,2) 3(1)', notes)).toEqual(new Set<SubqueueId>(['1-1', '1-2', '2-1', '2-2', '3-1']));
    expect(notes).toEqual(['joined subqueues "12" in queue 2 read as 1 and 2']);
  });

  it.each(['7(1)', '3(3)', '2(13)', '2(123)', 'щось', '5(1,2) і ще', '(1)', 'Без ГПВ 5(1)'])(
    'unknown subqueue text %j is a parse error',
    (text) => expectParseError(() => parseSubqueues(text)),
  );

  it('an empty subqueue cell means no outages in that slot', () => {
    const notes: string[] = [];
    expect(parseSubqueues('   ', notes)).toEqual(new Set());
    expect(notes).toHaveLength(1);
    // Every cell empty looks like a half-edited page, not a day without outages.
    expectParseError(() =>
      parseUzPage(page('30 листопада', hoursTable(['08-00 12-00', '12-00 16-00'], ['&nbsp;', ''])), nov30),
    );
  });
});

// --- Whole-page variants ---

function page(dateLine: string, table = ''): string {
  return `<html><body><article class="article"><div class="body">
<p align="center">Інформація про графіки погодинних відключень</p>
<p align="center"><br />&nbsp;${dateLine}</p>
${table}
<p>Слідкуйте за оновленням інформації.</p>
<table><tr><td colspan="3">3 черга І півчерга</td></tr><tr><td colspan="3">3 черга ІІ підчерга</td></tr></table>
</div></article></body></html>`;
}

function hoursTable(times: string[], queues: string[]): string {
  let s = '<table border="1"><tbody><tr><td><p>Години відключення</p></td>';
  for (const t of times) s += `<td>${t.split(' ').map((x) => `<p>${x}</p>`).join('')}</td>`;
  s += '</tr><tr><td><p>№ черги ГПВ (підчерги)</p></td>';
  for (const q of queues) s += `<td><p>${q}</p></td>`;
  return s + '</tr></tbody></table>';
}

describe('synthetic pages', () => {
  it('24-00 and all Без ГПВ', () => {
    const html = page('30 листопада', hoursTable(['00-00 08-00', '21-00 24-00'], ['Без ГПВ', '3(1)']));
    const hours = parseUzPage(html, nov30).days.get(nov30)!;
    expect(intervalsFor(hours, '3-1')).toEqual([intervalOf(21, 0, 24, 0)]);

    const none = page('30 листопада', hoursTable(['08-00 12-00'], ['Без ГПВ']));
    expect(parseUzPage(none, nov30).days.get(nov30)).toEqual({});
  });

  it('address headings give the subqueue list', () => {
    expect(parseUzPage(page('30 листопада'), nov30).subqueues).toEqual(['3-1', '3-2']);
  });

  it('mismatched columns, missing date and missing body are parse errors', () => {
    expectParseError(() =>
      parseUzPage(page('30 листопада', hoursTable(['08-00 12-00', '12-00 16-00'], ['3(1)'])), nov30),
    );
    expectParseError(() => parseUzPage(page('Інформація', hoursTable(['08-00 12-00'], ['3(1)'])), nov30));
    expectParseError(() => parseUzPage('<html><body><p>30 листопада</p></body></html>', nov30));
  });
});
