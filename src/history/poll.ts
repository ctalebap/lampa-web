// One check of the UZ page: download, parse, merge into the history (SPEC §4).

import { kyivDate } from '../dates';
import { SourceError, decodeDayHours, encodeDayHours, type DayHours, type IsoDate } from '../model';
import { parseUzPage } from '../parser/uzPage';
import { parseEnergy, type EnergyBodies } from '../source/energySource';
import type { Downloader } from '../source/uzSource';
import type { HistoryStore, StoredDay } from './store';

/** A date whose published table is new or different; src/push/fanout.ts turns these into notifications. */
export interface DayChange {
  date: IsoDate;
  /** Null when the date had no table before. */
  before: DayHours | null;
  after: DayHours;
}

export type PollResult =
  | {
      ok: true;
      notModified: boolean;
      changes: DayChange[];
      notes: string[];
      /** The first successful check ever: a silent baseline, nothing was shown before (RULES §5.7). */
      baseline: boolean;
    }
  | { ok: false; error: SourceError };

export interface PollDeps {
  store: HistoryStore;
  download: Downloader;
  now: Date;
  log?: (message: string) => void;
}

/**
 * Rules:
 * - a date with an hours table replaces what was stored for it;
 * - a date shown without one keeps the stored table and changes nothing (RULES §4.5);
 * - dates no longer on the page stay stored, because the page replaces its date in the evening (RULES §4.2);
 * - a failed download or parse records the attempt and touches no schedule (RULES §4.4).
 */
export async function poll({ store, download, now, log = console.log }: PollDeps): Promise<PollResult> {
  const at = now.toISOString();
  const state = await store.pageState();

  const failWith = async (error: SourceError): Promise<PollResult> => {
    log(`check failed: ${error.kind} ${error.message}`);
    await store.write({
      state: { ...state, checkedAt: at, errorKind: error.kind, errorMessage: error.message },
      days: [],
      versions: [],
    });
    return { ok: false, error };
  };

  // The old page gives HTML and validators; the new API gives JSON answers and has no validators.
  let source: { html: string } | { bodies: EnergyBodies };
  let etag: string | null = null;
  let lastModified: string | null = null;
  try {
    const d = await download({ etag: state.etag, lastModified: state.lastModified });
    if (d.kind === 'notModified') {
      // Only possible after a successful parse stored the validators, so the stored data is current.
      await store.write({
        state: { ...state, fetchedAt: at, checkedAt: at, errorKind: null, errorMessage: null },
        days: [],
        versions: [],
      });
      return { ok: true, notModified: true, changes: [], notes: [], baseline: false };
    }
    if (d.kind === 'api') source = { bodies: d.bodies as EnergyBodies };
    else {
      source = { html: d.html };
      ({ etag, lastModified } = d);
    }
  } catch (e) {
    return failWith(e instanceof SourceError ? e : new SourceError('network', String(e)));
  }

  let page;
  try {
    page = 'html' in source ? parseUzPage(source.html, kyivDate(now)) : parseEnergy(source.bodies, kyivDate(now));
  } catch (e) {
    return failWith(e instanceof SourceError ? e : new SourceError('parse', String(e)));
  }
  for (const n of page.notes) log(`parser note: ${n}`);

  const published = [...page.days].filter((e): e is [IsoDate, DayHours] => e[1] !== null);
  const stored = await store.days([...page.days.keys()]);

  for (const [date, hours] of page.days) {
    if (hours === null && stored.has(date)) {
      log(`hours table for ${date} is gone from the page; keeping the stored one (RULES §4.5)`);
    }
  }

  const days: StoredDay[] = [];
  const versions: { date: IsoDate; seenAt: string; hoursJson: string }[] = [];
  const changes: DayChange[] = [];
  for (const [date, hours] of published) {
    const json = encodeDayHours(hours);
    const old = stored.get(date);
    if (old && old.hoursJson === json) {
      days.push({ ...old, seenAt: at });
      continue;
    }
    days.push({ date, hoursJson: json, publishedAt: old?.publishedAt ?? at, changedAt: at, seenAt: at });
    versions.push({ date, seenAt: at, hoursJson: json });
    changes.push({ date, before: old ? decodeDayHours(old.hoursJson) : null, after: hours });
  }

  await store.write({
    state: {
      fetchedAt: at,
      checkedAt: at,
      errorKind: null,
      errorMessage: null,
      sourceHash: await sha256(page.text),
      etag,
      lastModified,
    },
    days,
    versions,
  });
  return { ok: true, notModified: false, changes, notes: page.notes, baseline: state.fetchedAt === null };
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
