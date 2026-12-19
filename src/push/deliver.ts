// Sends push jobs (the queue consumer's work, SPEC §3.1, §7).

import { renderNote, type PushJob } from './jobs';
import type { PushStore } from './store';
import { pushRequest, type VapidKeys } from './webpush';

/** What happened to one job: delivered, the subscription is gone, try again later, or not worth retrying. */
export type Outcome = 'ok' | 'gone' | 'retry' | 'dropped';

export interface DeliverDeps {
  store: Pick<PushStore, 'getMany' | 'delete' | 'markOk'>;
  vapid: VapidKeys;
  fetch: (request: Request) => Promise<Response>;
  now: Date;
  log?: (message: string) => void;
}

export async function deliver(jobs: readonly PushJob[], deps: DeliverDeps): Promise<Outcome[]> {
  const { store, vapid, now, log = console.log } = deps;
  const subs = new Map((await store.getMany([...new Set(jobs.map((j) => j.subId))])).map((s) => [s.id, s]));
  const okIds = new Set<string>();
  const gone = new Set<string>();

  const outcomes = await Promise.all(
    jobs.map(async (job): Promise<Outcome> => {
      const sub = subs.get(job.subId);
      if (!sub) return 'dropped'; // unsubscribed since the job was queued
      const { payload, options } = renderNote(job.note, sub.lang, now);
      let response: Response;
      try {
        response = await deps.fetch(await pushRequest(sub, JSON.stringify(payload), vapid, options, now));
      } catch (e) {
        log(`push to ${new URL(sub.endpoint).host} failed: ${String(e)}`);
        return 'retry';
      }
      if (response.ok) {
        okIds.add(sub.id);
        return 'ok';
      }
      // 404 and 410: the browser dropped the subscription; it will never work again.
      if (response.status === 404 || response.status === 410) {
        gone.add(sub.id);
        return 'gone';
      }
      log(`push to ${new URL(sub.endpoint).host}: HTTP ${response.status} ${await response.text().catch(() => '')}`.slice(0, 300));
      return response.status === 429 || response.status >= 500 ? 'retry' : 'dropped';
    }),
  );

  for (const id of gone) await store.delete(id);
  await store.markOk([...okIds], now);
  return outcomes;
}
