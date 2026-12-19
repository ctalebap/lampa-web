// Daily counters for the owner's report (SPEC §9.1, `npm run stats`). They count notifications by kind
// and outcome, and checks of the UZ page by outcome, never people: nothing here can tell one subscriber from
// another.

import type { Outcome } from './push/deliver';
import type { PushJob } from './push/jobs';
import type { IsoDate } from './model';

export interface StatsStore {
  /** Adds each count to that date's counter, creating it at zero first. */
  add(date: IsoDate, counts: ReadonlyMap<string, number>): Promise<void>;
}

/** "change.ok", "reminder.gone", ...: one counter per note kind and delivery outcome. */
export function pushCounts(jobs: readonly PushJob[], outcomes: readonly Outcome[]): Map<string, number> {
  const counts = new Map<string, number>();
  jobs.forEach((job, i) => {
    const key = `${job.note.kind}.${outcomes[i]}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  });
  return counts;
}

/** "check.ok", "check.http", ...: the outcome of one check of the UZ page, plus "check.retry" per extra attempt. */
export function checkCounts(outcome: 'ok' | 'network' | 'http' | 'parse', retries: number): Map<string, number> {
  const counts = new Map([[`check.${outcome}`, 1]]);
  if (retries > 0) counts.set('check.retry', retries);
  return counts;
}

export class D1StatsStore implements StatsStore {
  constructor(private readonly db: D1Database) {}

  async add(date: IsoDate, counts: ReadonlyMap<string, number>): Promise<void> {
    if (counts.size === 0) return;
    const stmt = this.db.prepare(
      'INSERT INTO stats_daily (date, key, count) VALUES (?1, ?2, ?3) ON CONFLICT (date, key) DO UPDATE SET count = count + ?3',
    );
    await this.db.batch([...counts].map(([key, n]) => stmt.bind(date, key, n)));
  }
}
