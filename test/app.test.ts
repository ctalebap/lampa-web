// Routes (SPEC §5, §6) against an in-memory history filled by the real poller.

import { beforeAll, describe, expect, it } from 'vitest';
import { AddressBook } from '../src/addresses/book';
import { handle, type AppDeps } from '../src/app';
import { poll } from '../src/history/poll';
import type { ScheduleData } from '../src/schedule/choice';
import { SAMPLE_TSV } from './addresses.test';
import { MemoryStore } from './memoryStore';
import { fixture } from './samples';

/** Kyiv is UTC+2 in winter. */
const kyiv = (date: string, hh: number, mm: number) =>
  new Date(`${date}T${String(hh - 2).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00Z`);

const dec9 = '2026-12-09';
const store = new MemoryStore();
let now = kyiv(dec9, 17, 0);
const deps: AppDeps = { store, book: AddressBook.decode(SAMPLE_TSV), now: () => now };

beforeAll(async () => {
  // The live page of 2026-12-09: today and tomorrow on one page.
  const page = async () => ({ kind: 'page' as const, html: fixture('uz_622320_2026-12-09_two_dates.html'), etag: null, lastModified: null });
  await poll({ store, download: page, now: kyiv(dec9, 16, 55), log: () => {} });
});

const get = (path: string, cookie?: string) =>
  handle(new Request(`https://lampa.test${path}`, { headers: cookie ? { Cookie: cookie } : {} }), deps);

describe('GET /api/schedule/:sq', () => {
  it('returns the subqueue’s intervals for the stored days', async () => {
    const r = await get('/api/schedule/3-1');
    expect(r.status).toBe(200);
    const data = (await r.json()) as ScheduleData;
    expect(data).toMatchObject({
      subqueue: '3-1',
      days: { '2026-12-09': [[990, 1200]], '2026-12-10': [[1020, 1200]] },
      fetchedAt: kyiv(dec9, 16, 55).toISOString(),
      error: null,
    });
  });

  it('a subqueue with no outages gets an empty list, not a missing day', async () => {
    const data = (await (await get('/api/schedule/3-2')).json()) as ScheduleData;
    expect(data.days['2026-12-09']).toEqual([]);
  });

  it('rejects subqueues that do not exist', async () => {
    expect((await get('/api/schedule/7-1')).status).toBe(404);
    expect((await get('/api/schedule/3-3')).status).toBe(404);
  });
});

describe('GET /api/addresses', () => {
  it('returns at most 10 hits and the total', async () => {
    const body = (await (await get('/api/addresses?q=%D0%9B%D1%8C%D0%B2%D1%96%D0%B2')).json()) as { total: number; results: unknown[] };
    expect(body.results).toHaveLength(10);
    expect(body.total).toBeGreaterThan(10);
  });

  it('reports the matched house', async () => {
    const body = (await (await get(`/api/addresses?q=${encodeURIComponent('городоцька 286')}`)).json()) as {
      results: { subqueue: string; matched: string[] }[];
    };
    expect(body.results).toContainEqual(expect.objectContaining({ subqueue: '1-2', matched: ['286б'] }));
  });
});

describe('pages', () => {
  it('first visit shows the address search', async () => {
    const r = await get('/');
    expect(r.status).toBe(200);
    const html = await r.text();
    expect(html).toContain('Ваша адреса');
    expect(html).toContain('name="q"');
    expect(r.headers.get('Content-Security-Policy')).toContain("script-src 'self' https://static.cloudflareinsights.com;");
    // Cloudflare Web Analytics (SPEC §9.1): its beacon reports here.
    expect(r.headers.get('Content-Security-Policy')).toContain("connect-src 'self' https://cloudflareinsights.com;");
  });

  it('with a saved subqueue, the first page leads with the next outage', async () => {
    now = kyiv(dec9, 15, 0);
    const html = await (await get('/', `sq=3-1; addr=${encodeURIComponent('Львів, Городоцька 286б')}`)).text();
    expect(html).toContain('Відключення о 16:30');
    expect(html).toContain('16:30–20:00 · 3 год 30 хв');
    expect(html).toContain('Львів, Городоцька 286б');
    expect(html).toContain('Завтра · Чт 10.12');
    expect(html).not.toContain('Зробити моєю');
  });

  it('offers a share link to the subqueue page and an (i) disclaimer beside the source', async () => {
    const html = await (await get('/', 'sq=3-1')).text();
    expect(html).toMatch(/<a class="link icon-link" href="\/3-1" data-share><svg class="ic"[^]*?<\/svg>Поділитися<\/a>/);
    expect(html).toContain('popovertarget="disclaimer" aria-label="Про дані"');
    // The dialog sits outside #app, which the page script redraws every minute.
    expect(html).toMatch(/<\/main>\s*<div id="disclaimer" class="dialog" popover/);
    expect(html).toContain('Lampa — неофіційний сервіс.');
    expect(html).toContain('Ми не відповідаємо за те, коли світло насправді є чи його немає.');
  });

  it('puts the banner above the schedule, outside #app, and only on the schedule page', async () => {
    const html = await (await get('/', 'sq=3-1')).text();
    expect(html).toMatch(/<div class="banner" id="banner"><img src="\/banner-645.webp"[^>]* alt=""[^>]*>.*<\/div><main id="app">/);
    expect(await (await get('/settings', 'sq=3-1')).text()).not.toContain('id="banner"');
  });

  it('has terms of use with the same disclaimer, linked from settings', async () => {
    const uk = await (await get('/terms')).text();
    expect(uk).toContain('<h1>Умови користування</h1>');
    expect(uk).toContain('<h2>Неофіційний сервіс</h2><ul class="plain"><li>Lampa — неофіційний сервіс.');
    const en = await (await get('/terms', 'lang=en')).text();
    expect(en).toContain('<h1>Terms of use</h1>');
    expect(en).toContain('We are not responsible for when the power is actually on or off.');
    expect(await (await get('/settings')).text()).toContain('href="/terms"');
  });

  it('shows the subqueue as a badge beside the address, and alone without one', async () => {
    const withAddress = await (await get('/', `sq=3-1; addr=${encodeURIComponent('Львів, Городоцька 286б')}`)).text();
    expect(withAddress).toContain(
      '<span class="where">Львів, Городоцька 286б <span class="sq" title="Підчерга 3-1">' +
        '<span class="sr-only">Підчерга 3-1</span><span aria-hidden="true">3-1</span></span></span>',
    );
    const subqueueOnly = await (await get('/', 'sq=3-1')).text();
    expect(subqueueOnly).toContain('<span class="where">Підчерга 3-1</span>');
    expect(subqueueOnly).not.toContain('class="sq"');
  });

  it('during an outage it says until when', async () => {
    now = kyiv(dec9, 17, 0);
    const html = await (await get('/', 'sq=3-1')).text();
    expect(html).toContain('Світла немає до 20:00');
    expect(html).toContain('class="now outage current"');
  });

  it('after today’s last outage it switches to tomorrow', async () => {
    now = kyiv(dec9, 21, 0);
    const html = await (await get('/', 'sq=3-1')).text();
    expect(html).toContain('<p class="date">Завтра · Чт 10.12</p><h1>Відключення о 17:00</h1>');
  });

  it('/:sq shows that subqueue and offers to make it mine', async () => {
    now = kyiv(dec9, 15, 0);
    const html = await (await get('/4-2', `sq=3-1; addr=${encodeURIComponent('Львів, Городоцька')}`)).text();
    expect(html).toContain('Підчерга 4-2');
    expect(html).toContain('Зробити моєю');
    expect(html).not.toContain('Городоцька'); // the saved address belongs to another subqueue
  });

  it('server-side search works without a script', async () => {
    const html = await (await get(`/address?q=${encodeURIComponent('Ходовичі Стрийська 14')}`)).text();
    expect(html).toContain('<span class="street">Ходовичі - Стрий, вул.Стрийська</span>');
    expect(html).toContain('name="label" value="Ходовичі - Стрий, вул.Стрийська 14"');
  });

  it('escapes the saved label and keeps embedded JSON inert', async () => {
    const evil = '</script><img src=x onerror=alert(1)>';
    const html = await (await get('/', `sq=3-1; addr=${encodeURIComponent(evil)}`)).text();
    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('</script><img');
    expect(html).toContain('&#60;/script&#62;&#60;img');
  });

  it('a broken cookie is ignored', async () => {
    const html = await (await get('/', 'sq=9-9; addr=%E0%A4%A')).text();
    expect(html).toContain('Ваша адреса');
  });

  it('unknown paths are 404', async () => {
    expect((await get('/nope')).status).toBe(404);
  });
});

describe('POST /choose', () => {
  const post = (fields: Record<string, string>, base = 'https://lampa.test') =>
    handle(new Request(`${base}/choose`, { method: 'POST', body: new URLSearchParams(fields) }), deps);

  it('saves the subqueue and address in cookies and goes home', async () => {
    const r = await post({ sq: '1-2', label: 'Львів, Городоцька 286б' });
    expect(r.status).toBe(303);
    expect(r.headers.get('Location')).toBe('/');
    const cookies = r.headers.getSetCookie();
    expect(cookies[0]).toMatch(/^sq=1-2; Path=\/; Max-Age=\d+; SameSite=Lax; Secure$/);
    expect(cookies[1]).toContain(`addr=${encodeURIComponent('Львів, Городоцька 286б')}`);
  });

  it('without a label it clears the address; plain http gets no Secure flag', async () => {
    const r = await post({ sq: '4-2' }, 'http://localhost:8787');
    const cookies = r.headers.getSetCookie();
    expect(cookies[0]).not.toContain('Secure');
    expect(cookies[1]).toMatch(/^addr=; .*Max-Age=0/);
  });

  it('rejects a bad subqueue', async () => {
    expect((await post({ sq: '7-1' })).status).toBe(400);
  });
});

describe('language and theme (SPEC §6.3)', () => {
  it('pages are Ukrainian by default and follow the system theme', async () => {
    now = kyiv(dec9, 15, 0);
    const html = await (await get('/', 'sq=3-1')).text();
    expect(html).toContain('<html lang="uk">');
    expect(html).toContain('media="(prefers-color-scheme: dark)"');
    expect(html).toContain('<link rel="manifest" href="/manifest.webmanifest">');
    expect(html).toContain('"lang":"uk"');
  });

  it('the lang cookie switches the page to English', async () => {
    now = kyiv(dec9, 17, 0);
    const html = await (await get('/', 'sq=3-1; lang=en')).text();
    expect(html).toContain('<html lang="en">');
    expect(html).toContain('No power until 20:00');
    expect(html).toContain('Tomorrow · Th 10.12');
    expect(html).toContain('"lang":"en"');
  });

  it('a chosen theme is set on <html> with one theme colour', async () => {
    const html = await (await get('/', 'sq=3-1; theme=dark')).text();
    expect(html).toContain('<html lang="uk" data-theme="dark">');
    expect(html).toContain('<meta name="color-scheme" content="dark">');
    expect(html).not.toContain('prefers-color-scheme');
  });

  it('bad values fall back to the defaults', async () => {
    const html = await (await get('/', 'sq=3-1; lang=de; theme=pink')).text();
    expect(html).toContain('<html lang="uk">');
  });
});

describe('settings', () => {
  const post = (path: string, fields: Record<string, string> = {}) =>
    handle(new Request(`https://lampa.test${path}`, { method: 'POST', body: new URLSearchParams(fields) }), deps);

  it('shows the saved address and checks the current options', async () => {
    const html = await (await get('/settings', `sq=1-2; addr=${encodeURIComponent('Львів, Городоцька 286б')}; theme=light`)).text();
    expect(html).toContain('<h1>Налаштування</h1>');
    expect(html).toContain('<span class="where">Львів, Городоцька 286б</span>');
    expect(html).toContain('value="uk" checked');
    expect(html).toContain('value="light" checked');
    expect(html).toContain('action="/forget"');
  });

  it('without a saved choice there is nothing to forget', async () => {
    const html = await (await get('/settings')).text();
    expect(html).toContain('Не вибрано');
    expect(html).not.toContain('action="/forget"');
    expect(html).toContain('value="system" checked');
  });

  it('saves language and theme; the system theme deletes the cookie', async () => {
    let r = await post('/settings', { lang: 'en', theme: 'dark' });
    expect(r.status).toBe(303);
    expect(r.headers.get('Location')).toBe('/settings');
    expect(r.headers.getSetCookie()).toEqual([
      expect.stringMatching(/^lang=en; Path=\/; Max-Age=\d+; SameSite=Lax; Secure$/),
      expect.stringMatching(/^theme=dark; /),
    ]);
    r = await post('/settings', { lang: 'xx', theme: 'system' });
    expect(r.headers.getSetCookie()).toEqual([expect.stringMatching(/^theme=; Path=\/; Max-Age=0/)]);
  });

  it('forgetting clears the address but keeps language and theme', async () => {
    const r = await post('/forget');
    expect(r.status).toBe(303);
    expect(r.headers.get('Location')).toBe('/');
    const cookies = r.headers.getSetCookie();
    expect(cookies).toHaveLength(4);
    expect(cookies[0]).toMatch(/^sq=; Path=\/; Max-Age=0/);
    expect(cookies[1]).toMatch(/^addr=; Path=\/; Max-Age=0/);
    expect(cookies[2]).toMatch(/^push=; Path=\/; Max-Age=0.*; HttpOnly$/);
    expect(cookies[3]).toMatch(/^merge=; Path=\/; Max-Age=0/);
  });

  it('every page links to settings', async () => {
    for (const path of ['/', '/4-2', '/address', '/nope']) {
      expect(await (await get(path, 'sq=3-1')).text()).toContain('href="/settings"');
    }
  });
});
