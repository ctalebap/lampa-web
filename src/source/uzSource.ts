// Downloads the UZ Lviv Oblast schedule page (RULES §4.1). Once for everyone, from the cron handler.

import { SourceError } from '../model';

export const UZ_URL =
  'https://www.uz.gov.ua/about/activity/electropostachannia/electro_consumers/temporary_shutdown/grafikiobmezhen/622320/';

export const USER_AGENT = 'LampaWeb/0.1';

export type Download =
  | { kind: 'page'; html: string; etag: string | null; lastModified: string | null }
  /** The answers of energy.uz.gov.ua (energySource.ts), keyed by probe subqueue, since 2026-12-17. */
  | { kind: 'api'; bodies: Partial<Record<string, string>> }
  | { kind: 'notModified' };

export interface Validators {
  etag: string | null;
  lastModified: string | null;
}

export type Downloader = (validators: Validators) => Promise<Download>;

/** @throws SourceError of kind "network" or "http". */
export async function downloadUzPage(validators: Validators, fetchFn: typeof fetch = fetch): Promise<Download> {
  const headers: Record<string, string> = { 'User-Agent': USER_AGENT, Accept: 'text/html' };
  if (validators.etag) headers['If-None-Match'] = validators.etag;
  if (validators.lastModified) headers['If-Modified-Since'] = validators.lastModified;

  let response: Response;
  try {
    response = await fetchFn(UZ_URL, { headers, signal: AbortSignal.timeout(30_000) });
  } catch (e) {
    throw new SourceError('network', e instanceof Error ? e.message : String(e));
  }
  if (response.status === 304) return { kind: 'notModified' };
  if (response.status !== 200) throw new SourceError('http', `HTTP ${response.status}`);
  const type = response.headers.get('Content-Type') ?? '';
  if (!/html/i.test(type)) throw new SourceError('http', `unexpected content type "${type}"`);
  let html: string;
  try {
    html = await response.text();
  } catch (e) {
    throw new SourceError('network', e instanceof Error ? e.message : String(e));
  }
  if (html === '') throw new SourceError('http', 'empty body');
  return {
    kind: 'page',
    html,
    etag: response.headers.get('ETag'),
    lastModified: response.headers.get('Last-Modified'),
  };
}

/**
 * Pauses before the 2nd and 3rd attempt. The site refuses or drops a request from a data centre now and then
 * (SPEC §4.4), and a second try a few seconds later usually gets through. A parse error is not retried:
 * the page itself is the problem.
 */
export const RETRY_DELAYS_MS = [3_000, 10_000];

/** Downloads with retries; `onRetry` is told about each extra attempt. Throws the last attempt's error. */
export async function downloadWithRetry(
  validators: Validators,
  download: Downloader = downloadUzPage,
  opts: { delays?: readonly number[]; sleep?: (ms: number) => Promise<void>; onRetry?: (error: SourceError) => void } = {},
): Promise<Download> {
  const { delays = RETRY_DELAYS_MS, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), onRetry } = opts;
  for (let attempt = 0; ; attempt++) {
    try {
      return await download(validators);
    } catch (e) {
      if (!(e instanceof SourceError) || attempt >= delays.length) throw e;
      onRetry?.(e);
      await sleep(delays[attempt]!);
    }
  }
}
