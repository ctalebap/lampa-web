// Lampa Web Worker (SPEC §3): the routes (with optional Google sign-in), two crons and the push queue.
// - every 5 min: poll energy.uz.gov.ua; changes for subqueues with subscribers become push jobs;
// - every minute: reminders due now become push jobs;
// - the queue consumer sends the jobs (Web Push, VAPID).

import { bundledAddressBook } from './addresses/bundled';
import { handle } from './app';
import { googleKeys } from './auth/google';
import { D1UserStore } from './auth/users';
import { addDays, kyivDate } from './dates';
import { D1HistoryStore } from './history/store';
import { poll } from './history/poll';
import { decodeDayHours, type DayHours, type IsoDate } from './model';
import { deliver, type DeliverDeps } from './push/deliver';
import { changeJobs, reminderJobs, type PushJob } from './push/jobs';
import { D1PushStore } from './push/store';
import { checkCounts, D1StatsStore, pushCounts } from './stats';
import type { VapidKeys } from './push/webpush';
import { downloadEnergy } from './source/energySource';

export interface Env {
  DB: D1Database;
  /** Optional: without it, jobs are sent straight from the cron run (fine for a handful of subscribers). */
  PUSH_QUEUE?: Queue<PushJob>;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
  /** Google OAuth client id; with SESSION_SECRET it turns on "Sign in with Google" (SPEC §8). */
  GOOGLE_CLIENT_ID?: string;
  SESSION_SECRET?: string;
  /** Per-IP limits (SPEC §9): address searches, and writes (forms, subscribe, sign-in). */
  SEARCH_LIMIT?: RateLimit;
  WRITE_LIMIT?: RateLimit;
}

/** Must match wrangler.toml; any other trigger (the 5-minute one, or a manual run) polls. */
const REMINDER_CRON = '* * * * *';

function vapidOf(env: Env): VapidKeys | null {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY || !env.VAPID_SUBJECT) return null;
  return { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY, subject: env.VAPID_SUBJECT };
}

/** A queue message is at most 128 KB and a batch at most 100 messages; jobs are tiny. */
async function enqueue(env: Env, jobs: PushJob[], vapid: VapidKeys): Promise<void> {
  if (jobs.length === 0) return;
  if (env.PUSH_QUEUE) {
    for (let i = 0; i < jobs.length; i += 100) {
      await env.PUSH_QUEUE.sendBatch(jobs.slice(i, i + 100).map((body) => ({ body, contentType: 'json' as const })));
    }
    return;
  }
  await send(env, jobs, vapid);
}

/** Sends the jobs and adds their outcomes to today's counters; a counting failure never stops a push. */
async function send(env: Env, jobs: readonly PushJob[], vapid: VapidKeys) {
  const now = new Date();
  const deps: DeliverDeps = { store: new D1PushStore(env.DB), vapid, fetch: (r) => fetch(r), now };
  const outcomes = await deliver(jobs, deps);
  try {
    await new D1StatsStore(env.DB).add(kyivDate(now), pushCounts(jobs, outcomes));
  } catch (e) {
    console.log(`stats not saved: ${String(e)}`);
  }
  return outcomes;
}

async function runPoll(env: Env): Promise<void> {
  const now = new Date();
  let retries = 0;
  // Since 2026-12-17 the old page redirects to energy.uz.gov.ua; its API is asked instead (SPEC §4.3).
  const download = async () => ({
    kind: 'api' as const,
    bodies: await downloadEnergy({
      onRetry: (e) => {
        retries++;
        console.log(`check attempt failed, retrying: ${e.kind} ${e.message}`);
      },
    }),
  });
  const result = await poll({ store: new D1HistoryStore(env.DB), download, now });
  try {
    await new D1StatsStore(env.DB).add(kyivDate(now), checkCounts(result.ok ? 'ok' : result.error.kind, retries));
  } catch (e) {
    console.log(`stats not saved: ${String(e)}`);
  }
  const vapid = vapidOf(env);
  if (!result.ok || !vapid) return;
  const push = new D1PushStore(env.DB);
  const jobs = await changeJobs(result, push, now);
  if (result.changes.length > 0) console.log(`changed dates: ${result.changes.map((c) => c.date).join(', ')}; ${jobs.length} push jobs`);
  await enqueue(env, jobs, vapid);
  await push.pruneSent(addDays(kyivDate(now), -2));
}

async function runReminders(env: Env): Promise<void> {
  const vapid = vapidOf(env);
  if (!vapid) return;
  const now = new Date();
  const today = kyivDate(now);
  const stored = await new D1HistoryStore(env.DB).days([today, addDays(today, 1)]);
  const days = new Map<IsoDate, DayHours>([...stored].map(([d, row]) => [d, decodeDayHours(row.hoursJson)]));
  const jobs = await reminderJobs(days, new D1PushStore(env.DB), now);
  if (jobs.length > 0) console.log(`${jobs.length} reminders due`);
  await enqueue(env, jobs, vapid);
}

export default {
  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(controller.cron === REMINDER_CRON ? runReminders(env) : runPoll(env));
  },

  async queue(batch: MessageBatch<PushJob>, env: Env): Promise<void> {
    const vapid = vapidOf(env);
    if (!vapid) {
      batch.ackAll();
      return;
    }
    const outcomes = await send(env, batch.messages.map((m) => m.body), vapid);
    batch.messages.forEach((m, i) => (outcomes[i] === 'retry' ? m.retry({ delaySeconds: 30 }) : m.ack()));
  },

  async fetch(request: Request, env: Env): Promise<Response> {
    const vapid = vapidOf(env);
    return handle(request, {
      store: new D1HistoryStore(env.DB),
      book: bundledAddressBook(),
      now: () => new Date(),
      push: vapid ? { store: new D1PushStore(env.DB), vapidPublicKey: vapid.publicKey } : undefined,
      auth:
        env.GOOGLE_CLIENT_ID && env.SESSION_SECRET && env.SESSION_SECRET.length >= 32
          ? { users: new D1UserStore(env.DB), clientId: env.GOOGLE_CLIENT_ID, secret: env.SESSION_SECRET, keys: () => googleKeys() }
          : undefined,
      limits: { search: env.SEARCH_LIMIT, write: env.WRITE_LIMIT },
    });
  },
} satisfies ExportedHandler<Env, PushJob>;
