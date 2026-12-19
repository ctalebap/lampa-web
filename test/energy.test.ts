// The energy.uz.gov.ua API (SPEC §4.3), from the answers saved on 2026-12-17 (fixtures/energy_2026-12-17.json).

import { describe, expect, it } from 'vitest';
import { poll } from '../src/history/poll';
import { SourceError, intervalOf, intervalsFor, type SubqueueId } from '../src/model';
import { PROBES, downloadEnergy, parseEnergy, parseRange, probeUrl, type EnergyBodies } from '../src/source/energySource';
import { MemoryStore } from './memoryStore';
import { fixture } from './samples';

const dec17 = '2026-12-17';
const bodies = () => JSON.parse(fixture('energy_2026-12-17.json')) as EnergyBodies;

function expectParseError(run: () => unknown, text?: RegExp): void {
  try {
    run();
  } catch (e) {
    expect(e).toBeInstanceOf(SourceError);
    expect((e as SourceError).kind).toBe('parse');
    if (text) expect((e as SourceError).message).toMatch(text);
    return;
  }
  throw new Error('expected a parse error');
}

describe('parseEnergy', () => {
  it('reads yesterday and today by weekday; tomorrow is not published yet', () => {
    const page = parseEnergy(bodies(), dec17);
    expect([...page.days.keys()]).toEqual(['2026-12-16', dec17, '2026-12-18']);
    expect(page.days.get('2026-12-18')).toBeNull();
    const today = page.days.get(dec17)!;
    expect(intervalsFor(today, '3-1')).toEqual([intervalOf(17, 0, 20, 0)]);
    expect(intervalsFor(today, '1-1')).toEqual([intervalOf(14, 0, 17, 0)]);
    expect(intervalsFor(today, '4-1')).toEqual([intervalOf(10, 0, 13, 0), intervalOf(19, 30, 23, 30)]);
    expect(intervalsFor(today, '6-1')).toEqual([intervalOf(20, 0, 23, 0)]);
    const yesterday = page.days.get('2026-12-16')!;
    expect(intervalsFor(yesterday, '6-1')).toEqual([intervalOf(13, 0, 16, 0), intervalOf(23, 30, 24, 0)]);
    expect(page.subqueues).toHaveLength(12);
    expect(page.notes).toEqual([]);
  });

  it('"00:00" as an end is midnight at the end of the day', () => {
    expect(parseRange('23:00-00:00')).toEqual(intervalOf(23, 0, 24, 0));
    expect(parseRange('9:00 – 12:30')).toEqual(intervalOf(9, 0, 12, 30));
    expectParseError(() => parseRange('12:00-09:00'));
    expectParseError(() => parseRange('вранці'));
  });

  it('a subqueue missing from every answer fails the check instead of reading as "no outages"', () => {
    const b = bodies();
    delete b['6-1'];
    expectParseError(() => parseEnergy(b, dec17), /6-1/);
  });

  it('the region in emergency mode, or an answer that is not JSON, fails the check', () => {
    expectParseError(() => parseEnergy({ ...bodies(), '1-1': '{"status":"region_emergency","queues":[]}' }, dec17), /emergency/);
    expectParseError(() => parseEnergy({ ...bodies(), '1-1': '<html>' }, dec17), /not JSON/);
  });

  it('a weekday listed with an empty list means no outages that day for that queue', () => {
    const one = (sq: string, schedule: object) =>
      JSON.stringify({ status: 'queue_planned', queues: [{ number: sq, outage_type: 'planned', schedule }] });
    const all = Object.fromEntries(PROBES.map((p) => [p.sq, one(p.sq.replace('-', '.'), { friday: [] })]));
    all['3-1'] = one('3.1', { friday: ['08:00-10:00'] });
    const page = parseEnergy(all as EnergyBodies, dec17);
    const fri = page.days.get('2026-12-18')!;
    expect(intervalsFor(fri, '3-1')).toEqual([intervalOf(8, 0, 10, 0)]);
    expect(intervalsFor(fri, '1-1')).toEqual([]);
    expect(page.days.get(dec17)).toBeNull();
  });
});

describe('downloadEnergy', () => {
  it('skips probes whose subqueue an earlier answer already brought', async () => {
    const asked: string[] = [];
    const byUrl = new Map(PROBES.map((p) => [probeUrl(p), p.sq]));
    const saved = bodies();
    const fetchFn = (async (url: string) => {
      const sq = byUrl.get(url)!;
      asked.push(sq);
      return new Response(saved[sq] ?? '{"queues":[]}', { headers: { 'Content-Type': 'application/json' } });
    }) as unknown as typeof fetch;
    const got = await downloadEnergy({ fetchFn });
    // Авіаційна 7 (the 1-2 probe) is also 3.1, so the 3-1 probe is not asked.
    expect(asked).not.toContain('3-1');
    expect(Object.keys(got).sort()).toEqual(Object.keys(saved).sort());
  });

  it('retries a refused request and gives up with the last error', async () => {
    let calls = 0;
    const fetchFn = (async () => {
      calls++;
      return new Response('busy', { status: 503 });
    }) as unknown as typeof fetch;
    const retries: string[] = [];
    await expect(downloadEnergy({ fetchFn, sleep: async () => {}, onRetry: (e) => retries.push(e.message) })).rejects.toMatchObject({
      kind: 'http',
    });
    expect(calls).toBe(3);
    expect(retries).toEqual(['HTTP 503', 'HTTP 503']);
  });
});

describe('poll with the API', () => {
  it('stores the merged schedule like the old page did', async () => {
    const store = new MemoryStore();
    const now = new Date('2026-12-17T12:00:00Z');
    const result = await poll({ store, download: async () => ({ kind: 'api', bodies: bodies() }), now, log: () => {} });
    expect(result).toMatchObject({ ok: true, baseline: true });
    const days = await store.days(['2026-12-16', dec17, '2026-12-18']);
    expect([...days.keys()].sort()).toEqual(['2026-12-16', dec17]);
    expect(JSON.parse(days.get(dec17)!.hoursJson)['3-1' satisfies SubqueueId]).toEqual([[1020, 1200]]);
  });
});
