// Step 6: the calendar feed, the privacy page and the per-IP limits (SPEC §5, §9).

import { beforeAll, describe, expect, it } from 'vitest';
import { AddressBook } from '../src/addresses/book';
import { handle, type AppDeps, type Limiter } from '../src/app';
import { poll } from '../src/history/poll';
import { renderIcs } from '../src/ics';
import { stringsFor } from '../src/text';
import { SOURCE_URL } from '../src/version';
import { SAMPLE_TSV } from './addresses.test';
import { MemoryStore } from './memoryStore';
import { fixture } from './samples';

const kyiv = (date: string, hh: number, mm: number) =>
  new Date(`${date}T${String(hh - 2).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00Z`);
const dec9 = '2026-12-09';
const store = new MemoryStore();
const base: AppDeps = { store, book: AddressBook.decode(SAMPLE_TSV), now: () => kyiv(dec9, 17, 0) };

beforeAll(async () => {
  const page = async () => ({ kind: 'page' as const, html: fixture('uz_622320_2026-12-09_two_dates.html'), etag: null, lastModified: null });
  await poll({ store, download: page, now: kyiv(dec9, 16, 55), log: () => {} });
});

const get = (path: string, deps = base, headers: Record<string, string> = {}) =>
  handle(new Request(`https://lampa.test${path}`, { headers }), deps);

/** Unfolds and splits an iCalendar body into its lines. */
const icsLines = (body: string) => body.replace(/\r\n /g, '').split('\r\n');

describe('calendar feed', () => {
  it('has one event per outage, in UTC, with stable ids', async () => {
    const r = await get('/ics/3-1.ics');
    expect(r.status).toBe(200);
    expect(r.headers.get('Content-Type')).toBe('text/calendar; charset=utf-8');
    const body = await r.text();
    expect(body.endsWith('\r\n')).toBe(true);
    const lines = icsLines(body);
    expect(lines).toContain('X-WR-CALNAME:Lampa · відключення 3-1');
    // 3-1: 16:30–20:00 on Dec 9 and 17:00–20:00 on Dec 10, Kyiv time (UTC+2).
    expect(lines.filter((l) => l.startsWith('DTSTART:'))).toEqual(['DTSTART:20261209T143000Z', 'DTSTART:20261210T150000Z']);
    expect(lines.filter((l) => l.startsWith('DTEND:'))).toEqual(['DTEND:20261209T180000Z', 'DTEND:20261210T180000Z']);
    expect(lines).toContain('UID:3-1-2026-12-09-990-1200@lampa.test');
    expect(lines).toContain('SUMMARY:Відключення світла');
    expect(lines).toContain('URL:https://lampa.test/3-1');
    expect(lines).toContain(`DTSTAMP:20261209T145500Z`);
  });

  it('speaks English with ?lang=en, and a day without outages has no events', async () => {
    const en = icsLines(await (await get('/ics/3-1.ics?lang=en')).text());
    expect(en).toContain('SUMMARY:Power outage');
    const none = icsLines(await (await get('/ics/3-2.ics')).text());
    expect(none.some((l) => l.startsWith('UID:3-2-2026-12-09'))).toBe(false); // 3-2 has no outages on Dec 9
    expect((await get('/ics/7-1.ics')).status).toBe(404);
  });

  it('folds long lines at 75 octets without splitting a letter, and escapes text', () => {
    const s = { ...stringsFor('uk'), icsEvent: 'Відключення, ще; і ще \\ ' + 'дуже довга назва '.repeat(6) };
    const body = renderIcs({ sq: '1-1', days: [['2026-12-10', [[0, 1440]]]], stamp: new Date('2026-12-10T00:00:00Z'), origin: 'https://lampa.test', s });
    const enc = new TextEncoder();
    for (const line of body.split('\r\n')) expect(enc.encode(line).length).toBeLessThanOrEqual(75);
    const summary = icsLines(body).find((l) => l.startsWith('SUMMARY:'))!;
    expect(summary.startsWith('SUMMARY:Відключення\\, ще\\; і ще \\\\ дуже')).toBe(true);
    // A whole day ends at the next midnight.
    expect(icsLines(body)).toContain('DTEND:20261210T220000Z');
  });

  it('settings link to the feed for the saved subqueue', async () => {
    const page = await (await get('/settings', base, { Cookie: 'sq=3-1; lang=en' })).text();
    expect(page).toContain('href="webcal://lampa.test/ics/3-1.ics?lang=en"');
    expect(page).toContain('value="https://lampa.test/ics/3-1.ics?lang=en"');
    // Google Calendar's subscribe page gets the feed's address in `cid`.
    expect(page).toContain(
      'href="https://calendar.google.com/calendar/r?cid=webcal%3A%2F%2Flampa.test%2Fics%2F3-1.ics%3Flang%3Den" target="_blank" rel="noopener">Add to Google Calendar</a>',
    );
    const none = await (await get('/settings')).text();
    expect(none).not.toContain('webcal:');
  });
});

describe('privacy page', () => {
  it('is linked from settings and says what is kept, in the chosen language', async () => {
    expect(await (await get('/settings')).text()).toContain('href="/privacy"');
    const uk = await (await get('/privacy')).text();
    expect(uk).toContain('<h1>Приватність</h1>');
    expect(uk).toContain('ідентифікатор акаунта Google (без пошти, імені й фото)');
    // Usage statistics (SPEC §9.1) are named, and the page no longer claims there are none.
    expect(uk).toContain('Cloudflare Web Analytics рахує відвідування сторінок');
    expect(uk).toContain('Лічильники за день');
    expect(uk).not.toContain('Немає аналітики');
    const en = await (await get('/privacy', base, { Cookie: 'lang=en' })).text();
    expect(en).toContain('<h1>Privacy</h1>');
  });

  it('names the repository as the contact, on privacy, terms and settings', async () => {
    for (const path of ['/privacy', '/terms']) {
      const page = await (await get(path)).text();
      expect(page).toContain(`href="${SOURCE_URL}/issues"`);
      expect(page).toContain('Вихідний код');
    }
    const settings = await (await get('/settings')).text();
    expect(settings).toContain('<h2>Відкритий код</h2>');
    expect(settings).toMatch(new RegExp(`<a class="link icon-link" href="${SOURCE_URL}"[^>]*><svg[^>]*>.*?</svg>Lampa на GitHub</a>`));
    const en = await (await get('/settings', base, { Cookie: 'lang=en' })).text();
    expect(en).toContain('<h2>Open source</h2>');
    expect(en).toContain('Lampa on GitHub');
  });
});

describe('rate limits', () => {
  /** Allows `n` calls per key, then refuses. */
  const counting = (n: number) => {
    const seen = new Map<string, number>();
    const limiter: Limiter = {
      async limit({ key }) {
        seen.set(key, (seen.get(key) ?? 0) + 1);
        return { success: seen.get(key)! <= n };
      },
    };
    return { limiter, seen };
  };

  it('searches beyond the limit get 429, per IP; schedule reads are not counted', async () => {
    const { limiter, seen } = counting(2);
    const deps = { ...base, limits: { search: limiter } };
    const ip = (a: string) => ({ 'CF-Connecting-IP': a });
    expect((await get('/api/addresses?q=1', deps, ip('1.1.1.1'))).status).toBe(200);
    expect((await get('/address?q=1', deps, ip('1.1.1.1'))).status).toBe(200);
    const over = await get('/api/addresses?q=1', deps, ip('1.1.1.1'));
    expect(over.status).toBe(429);
    expect(over.headers.get('Retry-After')).toBe('60');
    const page = await get('/address?q=1', deps, ip('1.1.1.1'));
    expect(page.status).toBe(429);
    expect(await page.text()).toContain('Забагато запитів');
    expect((await get('/api/addresses?q=1', deps, ip('2.2.2.2'))).status).toBe(200);
    expect((await get('/api/schedule/3-1', deps, ip('1.1.1.1'))).status).toBe(200);
    expect((await get('/address', deps, ip('1.1.1.1'))).status).toBe(200); // the empty search page
    expect([...seen.keys()]).toEqual(['s:1.1.1.1', 's:2.2.2.2']);
  });

  it('writes have their own limit', async () => {
    const { limiter } = counting(1);
    const deps = { ...base, limits: { write: limiter } };
    const post = () =>
      handle(new Request('https://lampa.test/choose', { method: 'POST', body: new URLSearchParams({ sq: '1-1' }), headers: { 'CF-Connecting-IP': '3.3.3.3' } }), deps);
    expect((await post()).status).toBe(303);
    expect((await post()).status).toBe(429);
    expect((await get('/api/addresses?q=1', deps, { 'CF-Connecting-IP': '3.3.3.3' })).status).toBe(200);
  });
});
