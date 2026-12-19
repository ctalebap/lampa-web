// The UZ schedule since 2026-12-17: energy.uz.gov.ua (SPEC §4.3). The old page (uzSource.ts) now redirects
// there. The new site is a script-driven app over a public JSON API that answers per address:
//
//   GET /api/outages/search?type=all&region_id=4&city=м. Львів&street=Городоцька&house=286Б
//   → {"status":"queue_planned","queues":[{"number":"3.1","outage_type":"planned",
//        "schedule":{"tuesday":["09:00-12:00","23:00-00:00"],"wednesday":[…],"thursday":[…]}}, …]}
//
// There is no list of all queues, so the poll asks a fixed address per subqueue (PROBES), skipping a probe whose
// subqueue an earlier answer already brought. The answers are merged by queue number into the same ParsedPage
// the old page gave, so history, diffs and notifications work as before.

import { addDays } from '../dates';
import {
  ALL_SUBQUEUES,
  SourceError,
  compareSubqueues,
  encodeDayHours,
  interval,
  normalizeIntervals,
  parseSubqueueId,
  type DayHours,
  type Interval,
  type IsoDate,
  type ParsedPage,
  type SubqueueId,
} from '../model';
import { RETRY_DELAYS_MS, USER_AGENT } from './uzSource';

/** Shown to visitors as the source. */
export const ENERGY_URL = 'https://energy.uz.gov.ua/outages';
export const ENERGY_API = 'https://energy.uz.gov.ua/api/outages/search';
/** Lviv Oblast in the API's region list. */
export const LVIV_REGION_ID = 4;

export interface Probe {
  sq: SubqueueId;
  city: string;
  street: string;
  house: string;
}

/**
 * One address per subqueue, found on 2026-12-17 by walking the API's city → street → house lists. An address
 * may belong to several queues (Авіаційна 7 is 1.2 and 3.1), so fewer requests are usually needed. If UZ moves
 * an address to another queue, that subqueue goes missing and the check fails with a parse error naming it;
 * replace the probe then.
 */
export const PROBES: readonly Probe[] = [
  { sq: '1-1', city: 'м. Львів', street: 'Двірцева', house: '1' },
  { sq: '1-2', city: 'м. Львів', street: 'Авіаційна', house: '7' },
  { sq: '2-1', city: 'м. Львів', street: 'Головатого', house: '11' },
  { sq: '2-2', city: 'перегін Пісочна-Більче', street: 'перегін Пісочна-Більче', house: 'Б/Н' },
  { sq: '3-1', city: 'м. Львів', street: 'Авіаційна', house: '2' },
  { sq: '3-2', city: 'м. Львів', street: 'Богдана Хмельницького', house: '76' },
  { sq: '4-1', city: 'м. Львів', street: 'вул. Шевченка', house: '317-Б' },
  { sq: '4-2', city: 'м. Львів', street: 'Малоголосківська', house: '32' },
  { sq: '5-1', city: 'м. Стрий', street: 'Вокзальна', house: '11' },
  { sq: '5-2', city: 'м. Львів', street: 'Г.Курмановича', house: '19' },
  { sq: '6-1', city: 'з.п. Семенівка', street: 'з.п. Семенівка', house: 'Б/Н' },
  { sq: '6-2', city: 'м. Львів', street: 'Конюшинна', house: '16' },
];

export function probeUrl(p: Probe): string {
  const q = new URLSearchParams({ type: 'all', region_id: String(LVIV_REGION_ID), city: p.city, street: p.street, house: p.house });
  return `${ENERGY_API}?${q}`;
}

/** The raw answers, keyed by the probe's subqueue, as the poll stores them in fixtures and hashes them. */
export type EnergyBodies = Partial<Record<SubqueueId, string>>;

/** Queue numbers in one answer, without failing on a malformed one (the parser reports that). */
function queuesIn(body: string): SubqueueId[] {
  try {
    const r = JSON.parse(body) as { queues?: { number?: unknown }[] };
    return (r.queues ?? []).map((q) => parseSubqueueId(String(q.number ?? ''))).filter((s): s is SubqueueId => s !== null);
  } catch {
    return [];
  }
}

/**
 * Asks the probes, each with the usual retries (RETRY_DELAYS_MS), skipping subqueues already covered.
 * @throws SourceError of kind "network" or "http" when a probe fails after its retries.
 */
export async function downloadEnergy(opts: {
  fetchFn?: typeof fetch;
  delays?: readonly number[];
  sleep?: (ms: number) => Promise<void>;
  onRetry?: (error: SourceError) => void;
} = {}): Promise<EnergyBodies> {
  const { fetchFn = fetch, delays = RETRY_DELAYS_MS, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), onRetry } = opts;
  const bodies: EnergyBodies = {};
  const covered = new Set<SubqueueId>();
  for (const probe of PROBES) {
    if (covered.has(probe.sq)) continue;
    for (let attempt = 0; ; attempt++) {
      try {
        bodies[probe.sq] = await getJson(probeUrl(probe), fetchFn);
        break;
      } catch (e) {
        if (!(e instanceof SourceError) || attempt >= delays.length) throw e;
        onRetry?.(e);
        await sleep(delays[attempt]!);
      }
    }
    for (const sq of queuesIn(bodies[probe.sq]!)) covered.add(sq);
  }
  return bodies;
}

async function getJson(url: string, fetchFn: typeof fetch): Promise<string> {
  let response: Response;
  try {
    response = await fetchFn(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: AbortSignal.timeout(30_000),
    });
  } catch (e) {
    throw new SourceError('network', e instanceof Error ? e.message : String(e));
  }
  if (response.status !== 200) throw new SourceError('http', `HTTP ${response.status}`);
  const type = response.headers.get('Content-Type') ?? '';
  if (!/json/i.test(type)) throw new SourceError('http', `unexpected content type "${type}"`);
  try {
    return await response.text();
  } catch (e) {
    throw new SourceError('network', e instanceof Error ? e.message : String(e));
  }
}

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const RANGE_RE = /^(\d{1,2}):(\d{2})\s*[-–—]\s*(\d{1,2}):(\d{2})$/;

function fail(reason: string): never {
  throw new SourceError('parse', reason);
}

function weekdayOf(date: IsoDate): string {
  return WEEKDAYS[new Date(`${date}T12:00:00Z`).getUTCDay()]!;
}

/** "09:00-12:00" → 540..720; an end of "00:00" (or "24:00") is midnight at the end of the day. */
export function parseRange(text: string): Interval {
  const m = RANGE_RE.exec(text.trim());
  if (!m) fail(`bad time range "${text}"`);
  const start = Number(m[1]) * 60 + Number(m[2]);
  let end = Number(m[3]) * 60 + Number(m[4]);
  if (end === 0) end = 24 * 60;
  try {
    return interval(start, end);
  } catch {
    fail(`bad time range "${text}"`);
  }
}

interface ApiQueue {
  number?: unknown;
  outage_type?: unknown;
  schedule?: unknown;
  updated_at?: unknown;
}

/**
 * Merges the answers into the shape the old page gave. The schedule is keyed by weekday; only yesterday, today
 * and tomorrow are read (the API keeps a few past days). A date is published when any queue has its weekday;
 * a queue without that weekday has no outages on it. Every subqueue must be present, or a missing one would
 * read as "no outages": that fails the check and keeps the stored schedule (RULES §4.4).
 */
export function parseEnergy(bodies: EnergyBodies, today: IsoDate): ParsedPage {
  const notes: string[] = [];
  const queues = new Map<SubqueueId, ApiQueue>();
  const keys = (Object.keys(bodies) as SubqueueId[]).sort(compareSubqueues);
  if (keys.length === 0) fail('no answers');
  for (const key of keys) {
    let r: { status?: unknown; queues?: unknown };
    try {
      r = JSON.parse(bodies[key]!) as typeof r;
    } catch {
      fail(`answer for ${key} is not JSON`);
    }
    if (r.status === 'region_emergency') fail('region is in emergency mode: no queue schedule');
    if (!Array.isArray(r.queues)) fail(`answer for ${key} has no queue list (status ${String(r.status)})`);
    for (const q of r.queues as ApiQueue[]) {
      const sq = parseSubqueueId(String(q.number ?? ''));
      if (!sq) fail(`unknown queue number "${String(q.number)}"`);
      if (q.outage_type !== undefined && q.outage_type !== 'planned') notes.push(`queue ${sq} outage_type ${String(q.outage_type)}`);
      const seen = queues.get(sq);
      if (seen && JSON.stringify(seen.schedule) !== JSON.stringify(q.schedule)) {
        notes.push(`queue ${sq} differs between answers; keeping the newer`);
        if (String(q.updated_at ?? '') <= String(seen.updated_at ?? '')) continue;
      }
      queues.set(sq, q);
    }
  }
  const missing = ALL_SUBQUEUES.filter((sq) => !queues.has(sq));
  if (missing.length > 0) fail(`no schedule for ${missing.join(', ')}: a probe address no longer has its queue`);

  const dates = [addDays(today, -1), today, addDays(today, 1)];
  const days = new Map<IsoDate, DayHours | null>();
  for (const date of dates) {
    const weekday = weekdayOf(date);
    let published = false;
    const hours: DayHours = {};
    for (const sq of ALL_SUBQUEUES) {
      const schedule = queues.get(sq)!.schedule;
      if (schedule === null || schedule === undefined) continue;
      if (typeof schedule !== 'object' || Array.isArray(schedule)) fail(`schedule of ${sq} is not an object`);
      const ranges = (schedule as Record<string, unknown>)[weekday];
      if (ranges === undefined) continue;
      if (!Array.isArray(ranges)) fail(`schedule of ${sq} on ${weekday} is not a list`);
      published = true;
      const list = normalizeIntervals(ranges.map((t) => parseRange(String(t))));
      if (list.length > 0) hours[sq] = list;
    }
    // Yesterday is history: only stored when the API still has it, never shown as "not published".
    if (published) days.set(date, hours);
    else if (date !== dates[0]) days.set(date, null);
  }
  // Canonical text of what was read, so an unchanged schedule hashes the same.
  const text = [...days].map(([d, h]) => `${d} ${h === null ? '-' : encodeDayHours(h)}`).join('\n');
  return { days, subqueues: [...queues.keys()].sort(compareSubqueues), text, notes };
}

