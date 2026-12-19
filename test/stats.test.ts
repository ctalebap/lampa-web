// Daily counters (SPEC §9.1): one count per note kind and delivery outcome, nothing per device.

import { describe, expect, it } from 'vitest';
import type { PushJob } from '../src/push/jobs';
import { pushCounts } from '../src/stats';

const change = (subId: string): PushJob => ({ subId, note: { kind: 'change', date: '2026-12-14', changes: [] } });
const reminder = (subId: string): PushJob => ({ subId, note: { kind: 'reminder', date: '2026-12-14', interval: { start: 480, end: 540 } } });

describe('pushCounts', () => {
  it('counts each job by note kind and outcome', () => {
    const jobs = [change('a'), change('b'), change('c'), reminder('a'), reminder('d')];
    const counts = pushCounts(jobs, ['ok', 'ok', 'gone', 'ok', 'retry']);
    expect(Object.fromEntries(counts)).toEqual({ 'change.ok': 2, 'change.gone': 1, 'reminder.ok': 1, 'reminder.retry': 1 });
  });

  it('is empty for no jobs', () => {
    expect(pushCounts([], []).size).toBe(0);
  });
});
