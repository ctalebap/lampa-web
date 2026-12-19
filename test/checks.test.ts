// Fewer "Не вдалося перевірити" (owner, 2026-12-14): retries within one check, a 30-minute grace before a
// failed check is shown, and counters for the report.

import { describe, expect, it } from 'vitest';
import { SourceError } from '../src/model';
import { choose, STALE_AFTER_MS, type ScheduleData } from '../src/schedule/choice';
import { downloadWithRetry, type Download } from '../src/source/uzSource';
import { checkCounts } from '../src/stats';

const page: Download = { kind: 'page', html: '<p>ok</p>', etag: null, lastModified: null };
const none = { etag: null, lastModified: null };

describe('retries', () => {
  it('a refused request is tried again after a pause, and the third try counts', async () => {
    const errors = [new SourceError('http', 'HTTP 503'), new SourceError('network', 'reset')];
    const waits: number[] = [];
    const retried: string[] = [];
    const d = await downloadWithRetry(none, async () => {
      const e = errors.shift();
      if (e) throw e;
      return page;
    }, { delays: [3000, 10000], sleep: async (ms) => void waits.push(ms), onRetry: (e) => retried.push(e.kind) });
    expect(d).toBe(page);
    expect(waits).toEqual([3000, 10000]);
    expect(retried).toEqual(['http', 'network']);
  });

  it('gives up after the last pause with the last error', async () => {
    let calls = 0;
    const run = downloadWithRetry(none, async () => {
      calls++;
      throw new SourceError('http', `HTTP 50${calls}`);
    }, { delays: [1, 1], sleep: async () => {} });
    await expect(run).rejects.toThrow('HTTP 503');
    expect(calls).toBe(3);
  });

  it('a success needs no retry', async () => {
    let calls = 0;
    await downloadWithRetry(none, async () => (calls++, page), { sleep: async () => {} });
    expect(calls).toBe(1);
  });
});

describe('"Не вдалося перевірити" waits 30 minutes', () => {
  const now = new Date('2026-12-14T10:00:00Z');
  const data = (minutesOld: number): ScheduleData => ({
    subqueue: '3-1',
    days: { '2026-12-14': [] },
    fetchedAt: new Date(now.getTime() - minutesOld * 60_000).toISOString(),
    checkedAt: now.toISOString(),
    error: 'http',
  });

  it('one failed check after a good one 10 minutes ago is not shown', () => {
    expect(choose(data(10), now).staleSince).toBeNull();
    expect(choose(data(STALE_AFTER_MS / 60_000), now).staleSince).toBeNull();
  });

  it('after 30 minutes without a good check it is', () => {
    expect(choose(data(31), now).staleSince).toBe(data(31).fetchedAt);
  });
});

describe('check counters', () => {
  it('count the outcome, and retries only when there were any', () => {
    expect(checkCounts('ok', 0)).toEqual(new Map([['check.ok', 1]]));
    expect(checkCounts('http', 2)).toEqual(new Map([['check.http', 1], ['check.retry', 2]]));
  });
});
