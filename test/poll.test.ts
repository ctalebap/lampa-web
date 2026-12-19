// The poller's merge rules.

import { describe, expect, it } from 'vitest';
import { poll } from '../src/history/poll';
import { SourceError, dayHoursFromSlots, decodeDayHours, encodeDayHours, intervalOf, intervalsFor } from '../src/model';
import type { Download, Downloader } from '../src/source/uzSource';
import { MemoryStore } from './memoryStore';
import { SAMPLE_2026_11_30, SAMPLE_2026_12_01, fixture } from './samples';

/** Kyiv is UTC+2 in winter. */
const at = (date: string, hh: number, mm: number) =>
  new Date(`${date}T${String(hh - 2).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00Z`);

const page = (name: string, etag: string | null = null): Downloader => async () => ({
  kind: 'page',
  html: fixture(name),
  etag,
  lastModified: null,
});

const html = (body: string): Downloader => async () => ({ kind: 'page', html: body, etag: null, lastModified: null });

const failing = (error: SourceError): Downloader => async () => {
  throw error;
};

const nov30 = '2026-11-30';
const dec1 = '2026-12-01';
const nov30Hours = dayHoursFromSlots(SAMPLE_2026_11_30);
const dec1Hours = dayHoursFromSlots(SAMPLE_2026_12_01);
const quiet = () => {};

function synthetic(dateLine: string, slots: [string, string][] | null): string {
  let table = '';
  if (slots) {
    table = '<table><tr><td>Години відключення</td>';
    for (const [t] of slots) table += `<td>${t}</td>`;
    table += '</tr><tr><td>№ черги ГПВ (підчерги)</td>';
    for (const [, q] of slots) table += `<td>${q}</td>`;
    table += '</tr></table>';
  }
  return `<article class="article"><div class="body"><p>${dateLine}</p>${table}</div></article>`;
}

describe('poll', () => {
  it('keeps the earlier day after the page switches (morning → 17:00 → 21:50)', async () => {
    const store = new MemoryStore();

    const morning = await poll({ store, download: page('uz_622320_2026-11-30.html'), now: at(nov30, 9, 0), log: quiet });
    expect(morning).toMatchObject({ ok: true, changes: [] });
    expect(store.stored.size).toBe(0); // shown without a table = not published

    const five = await poll({ store, download: page('uz_622320_2026-11-30_hours.html'), now: at(nov30, 17, 0), log: quiet });
    expect(five.ok && five.changes.map((c) => [c.date, c.before])).toEqual([[nov30, null]]);
    expect(store.hours(nov30)).toEqual(nov30Hours);
    expect(intervalsFor(store.hours(nov30)!, '3-1')).toEqual([]);

    const evening = await poll({ store, download: page('uz_622320_2026-12-01_hours.html'), now: at(nov30, 21, 50), log: quiet });
    expect(evening.ok && evening.changes.map((c) => c.date)).toEqual([dec1]);
    expect([...store.stored.keys()].sort()).toEqual([nov30, dec1]);
    expect(store.hours(nov30)).toEqual(nov30Hours);
    expect(intervalsFor(store.hours(dec1)!, '3-1')).toEqual([intervalOf(9, 0, 12, 30)]);

    expect(store.state.errorKind).toBeNull();
    expect(store.state.fetchedAt).toBe(at(nov30, 21, 50).toISOString());
    expect(store.state.sourceHash).toMatch(/^[0-9a-f]{64}$/);
    expect(store.versions.map((v) => v.date)).toEqual([nov30, dec1]);
  });

  it('the same table again only moves seenAt', async () => {
    const store = new MemoryStore();
    await poll({ store, download: page('uz_622320_2026-11-30_hours.html'), now: at(nov30, 17, 0), log: quiet });
    const again = await poll({ store, download: page('uz_622320_2026-11-30_hours.html'), now: at(nov30, 17, 5), log: quiet });
    expect(again).toMatchObject({ ok: true, changes: [] });
    const day = store.stored.get(nov30)!;
    expect(day.publishedAt).toBe(at(nov30, 17, 0).toISOString());
    expect(day.changedAt).toBe(at(nov30, 17, 0).toISOString());
    expect(day.seenAt).toBe(at(nov30, 17, 5).toISOString());
    expect(store.versions).toHaveLength(1);
  });

  it('a changed table is reported with the table before it', async () => {
    const store = new MemoryStore();
    await poll({ store, download: html(synthetic('01 грудня', [['08-00 12-00', '3(1)']])), now: at(nov30, 21, 0), log: quiet });
    const changed = await poll({
      store,
      download: html(synthetic('01 грудня', [['09-00 12-00', '3(1)']])),
      now: at(nov30, 22, 0),
      log: quiet,
    });
    expect(changed.ok && changed.changes).toEqual([
      { date: dec1, before: { '3-1': [intervalOf(8, 0, 12, 0)] }, after: { '3-1': [intervalOf(9, 0, 12, 0)] } },
    ]);
    const day = store.stored.get(dec1)!;
    expect(day.publishedAt).toBe(at(nov30, 21, 0).toISOString());
    expect(day.changedAt).toBe(at(nov30, 22, 0).toISOString());
  });

  it('a table disappearing keeps the stored intervals (RULES §4.5)', async () => {
    const store = new MemoryStore();
    await poll({ store, download: page('uz_622320_2026-12-01_hours.html'), now: at(nov30, 22, 0), log: quiet });
    const logs: string[] = [];
    const gone = await poll({ store, download: html(synthetic('01 ГРУДНЯ', null)), now: at(nov30, 22, 30), log: (m) => logs.push(m) });
    expect(gone).toMatchObject({ ok: true, changes: [] });
    expect(store.hours(dec1)).toEqual(dec1Hours);
    expect(logs.some((m) => m.includes('RULES §4.5'))).toBe(true);
  });

  it('an explicit all-Без ГПВ table removes intervals', async () => {
    const store = new MemoryStore();
    await poll({ store, download: page('uz_622320_2026-12-01_hours.html'), now: at(nov30, 22, 0), log: quiet });
    const cleared = await poll({
      store,
      download: html(synthetic('01 грудня', [['08-00 21-00', 'Без ГПВ']])),
      now: at(nov30, 22, 30),
      log: quiet,
    });
    expect(cleared.ok && cleared.changes.map((c) => c.after)).toEqual([{}]);
    expect(store.stored.get(dec1)!.hoursJson).toBe('{}');
  });

  it('a failed download records the attempt and keeps the data', async () => {
    const store = new MemoryStore();
    await poll({ store, download: page('uz_622320_2026-11-30_hours.html', '"v1"'), now: at(nov30, 17, 0), log: quiet });
    const failed = await poll({
      store,
      download: failing(new SourceError('network', 'timeout')),
      now: at(nov30, 17, 30),
      log: quiet,
    });
    expect(failed.ok).toBe(false);
    expect(store.hours(nov30)).toEqual(nov30Hours);
    expect(store.state).toMatchObject({
      fetchedAt: at(nov30, 17, 0).toISOString(),
      checkedAt: at(nov30, 17, 30).toISOString(),
      errorKind: 'network',
      errorMessage: 'timeout',
      etag: '"v1"',
    });

    await poll({ store, download: page('uz_622320_2026-11-30_hours.html'), now: at(nov30, 18, 0), log: quiet });
    expect(store.state.errorKind).toBeNull();
  });

  it('a parse error keeps the data and the old validators', async () => {
    const store = new MemoryStore();
    await poll({ store, download: page('uz_622320_2026-11-30_hours.html', '"v1"'), now: at(nov30, 17, 0), log: quiet });
    const bad: Downloader = async () => ({ kind: 'page', html: '<p>maintenance</p>', etag: '"v2"', lastModified: null });
    const failed = await poll({ store, download: bad, now: at(nov30, 17, 5), log: quiet });
    expect(failed.ok === false && failed.error.kind).toBe('parse');
    expect(store.hours(nov30)).toEqual(nov30Hours);
    expect(store.state.etag).toBe('"v1"');
  });

  it('304 Not Modified counts as a successful check and sends the validators', async () => {
    const store = new MemoryStore();
    await poll({ store, download: page('uz_622320_2026-11-30_hours.html', '"v1"'), now: at(nov30, 17, 0), log: quiet });
    let sent: unknown;
    const notModified: Downloader = async (v) => {
      sent = v;
      return { kind: 'notModified' } satisfies Download;
    };
    const r = await poll({ store, download: notModified, now: at(nov30, 17, 5), log: quiet });
    expect(r).toMatchObject({ ok: true, notModified: true, changes: [] });
    expect(sent).toEqual({ etag: '"v1"', lastModified: null });
    expect(store.state.fetchedAt).toBe(at(nov30, 17, 5).toISOString());
  });
});

describe('stored form', () => {
  it('round-trips and lists subqueues in order', () => {
    const json = encodeDayHours(dec1Hours);
    expect(json.startsWith('{"1-1":[[480,540],[960,1260]],"1-2"')).toBe(true);
    expect(decodeDayHours(json)).toEqual(dec1Hours);
  });
});
