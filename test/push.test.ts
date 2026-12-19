// Notifications end to end without a browser: who gets what, the texts, delivery, and the push routes.

import { beforeEach, describe, expect, it } from 'vitest';
import { AddressBook } from '../src/addresses/book';
import { handle, type AppDeps } from '../src/app';
import { poll } from '../src/history/poll';
import { interval, type DayHours } from '../src/model';
import { deliver } from '../src/push/deliver';
import { changeJobs, reminderJobs, renderNote, type PushJob } from '../src/push/jobs';
import type { PushSettings } from '../src/push/store';
import { b64urlEncode } from '../src/push/webpush';
import { SAMPLE_TSV } from './addresses.test';
import { MemoryPushStore } from './memoryPushStore';
import { MemoryStore } from './memoryStore';
import { fixture } from './samples';

const at = (date: string, h: number, m: number) =>
  new Date(`${date}T${String(h - 2).padStart(2, '0')}:${String(m).padStart(2, '0')}:00Z`);
const i = (s: number, e: number) => interval(s * 60, e * 60);

// A real browser key (RFC 8291 Appendix A), so payloads can be encrypted for it.
const KEYS = { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' };
const target = (n: number) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/device-${n}`, ...KEYS });
const settings = (over: Partial<PushSettings> = {}): PushSettings => ({ subqueue: '3-1', lang: 'uk', leadMin: 0, quiet: null, ...over });

let push: MemoryPushStore;
beforeEach(() => {
  push = new MemoryPushStore();
});

describe('change jobs', () => {
  it('the evening page of 30 November tells each subscriber about tomorrow in their own subqueue', async () => {
    const store = new MemoryStore();
    const a = await push.save(target(1), settings(), null, new Date());
    const b = await push.save(target(2), settings({ subqueue: '5-2' }), null, new Date());
    await push.save(target(3), settings({ subqueue: '4-1' }), null, new Date()); // no outage on 1 December

    // Baseline: the first check ever is silent.
    const first = await poll({ store, download: async () => ({ kind: 'page', html: fixture('uz_622320_2026-11-30_hours.html'), etag: null, lastModified: null }), now: at('2026-11-30', 17, 0), log: () => {} });
    if (!first.ok) throw first.error;
    expect(await changeJobs(first, push, at('2026-11-30', 17, 0))).toEqual([]);

    const next = await poll({ store, download: async () => ({ kind: 'page', html: fixture('uz_622320_2026-12-01_hours.html'), etag: null, lastModified: null }), now: at('2026-11-30', 21, 50), log: () => {} });
    if (!next.ok) throw next.error;
    const jobs = await changeJobs(next, push, at('2026-11-30', 21, 50));
    expect(jobs).toEqual([
      { subId: a, note: { kind: 'change', date: '2026-12-01', changes: [{ kind: 'added', interval: interval(540, 750) }] } },
      { subId: b, note: { kind: 'change', date: '2026-12-01', changes: [{ kind: 'added', interval: interval(750, 960) }] } },
    ]);
  });

  it('nothing without changes or subscribers', async () => {
    const change = { date: '2026-12-10', before: { '3-1': [i(8, 12)] } as DayHours, after: { '3-1': [i(9, 13)] } as DayHours };
    expect(await changeJobs({ changes: [change], baseline: false }, push, at('2026-12-10', 6, 0))).toEqual([]);
    await push.save(target(1), settings(), null, new Date());
    expect(await changeJobs({ changes: [], baseline: false }, push, at('2026-12-10', 6, 0))).toEqual([]);
    expect(await changeJobs({ changes: [change], baseline: false }, push, at('2026-12-10', 6, 0))).toHaveLength(1);
  });

  it('come during quiet hours by default; held back only where the device asked for that', async () => {
    const change = { date: '2026-12-10', before: { '3-1': [i(8, 12)] } as DayHours, after: { '3-1': [i(9, 13)] } as DayHours };
    const always = await push.save(target(1), settings({ quiet: { from: 23 * 60, to: 7 * 60 } }), null, new Date());
    const held = await push.save(target(2), settings({ quiet: { from: 23 * 60, to: 7 * 60, changes: true } }), null, new Date());
    const ids = async (h: number, m: number) =>
      (await changeJobs({ changes: [change], baseline: false }, push, at('2026-12-10', h, m))).map((j) => j.subId);
    expect(await ids(6, 59)).toEqual([always]); // inside 23:00–07:00
    expect(await ids(7, 0)).toEqual([always, held]); // the window has ended
    // Late evening, a change for tomorrow.
    const tomorrow = { ...change, date: '2026-12-11' };
    const late = await changeJobs({ changes: [tomorrow], baseline: false }, push, at('2026-12-10', 23, 30));
    expect(late.map((j) => j.subId)).toEqual([always]);
  });
});

describe('reminder jobs', () => {
  const days = new Map<string, DayHours>([['2026-12-10', { '3-1': [i(8, 12), i(23, 24)] }]]);

  it('go once to subscribers with that lead, outside their quiet hours', async () => {
    const fifteen = await push.save(target(1), settings({ leadMin: 15 }), null, new Date());
    await push.save(target(2), settings({ leadMin: 30 }), null, new Date());
    await push.save(target(3), settings({ leadMin: 15, subqueue: '4-1' }), null, new Date());
    const night = await push.save(target(4), settings({ leadMin: 15, quiet: { from: 22 * 60, to: 7 * 60 } }), null, new Date());

    const now = at('2026-12-10', 7, 45);
    expect(await reminderJobs(days, push, now)).toEqual([
      { subId: fifteen, note: { kind: 'reminder', date: '2026-12-10', interval: i(8, 12) } },
      { subId: night, note: { kind: 'reminder', date: '2026-12-10', interval: i(8, 12) } }, // 07:45 is after 07:00
    ]);
    // A second run in the same window sends nothing again.
    expect(await reminderJobs(days, push, at('2026-12-10', 7, 46))).toEqual([]);
    // 22:45 is inside 22:00–07:00 for the second one.
    expect((await reminderJobs(days, push, at('2026-12-10', 22, 45))).map((j) => j.subId)).toEqual([fifteen]);
  });
});

describe('texts', () => {
  const now = at('2026-12-10', 6, 0);

  it('change notification (RULES §5.7)', () => {
    const note = {
      kind: 'change' as const,
      date: '2026-12-10',
      changes: [
        { kind: 'changed' as const, old: i(8, 12), new: i(9, 13) },
        { kind: 'cancelled' as const, interval: i(14, 16) },
        { kind: 'added' as const, interval: i(18, 20) },
      ],
    };
    expect(renderNote(note, 'uk', now).payload).toEqual({
      title: 'Графік на Чт 10.12 змінено',
      body: 'Змінено: 08:00–12:00 → 09:00–13:00\nСкасовано: 14:00–16:00\nДодано: 18:00–20:00',
      tag: 'change-2026-12-10',
      url: '/',
    });
    expect(renderNote(note, 'en', now).payload.title).toBe('Schedule for Th 10.12 changed');
    expect(renderNote(note, 'en', now).options).toEqual({ ttl: 43200, urgency: 'normal', topic: 'change-2026-12-10' });
  });

  it('reminder (RULES §5.8), kept only until the outage starts', () => {
    const note = { kind: 'reminder' as const, date: '2026-12-10', interval: i(8, 12) };
    const r = renderNote(note, 'uk', at('2026-12-10', 7, 45));
    expect(r.payload).toMatchObject({ title: 'Lampa', body: 'О 08:00 відключення до 12:00 (4 год)', tag: 'reminder-2026-12-10-480' });
    expect(r.options).toEqual({ ttl: 900, urgency: 'high' });
    expect(renderNote(note, 'en', at('2026-12-10', 7, 45)).payload.body).toBe('Outage at 08:00 until 12:00 (4 h)');
  });
});

describe('deliver', () => {
  async function vapid() {
    const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign'])) as CryptoKeyPair;
    return {
      publicKey: b64urlEncode(new Uint8Array((await crypto.subtle.exportKey('raw', pair.publicKey)) as ArrayBuffer)),
      privateKey: ((await crypto.subtle.exportKey('jwk', pair.privateKey)) as JsonWebKey).d!,
      subject: 'https://lampa.test',
    };
  }

  it('acks delivered and gone, retries busy and unreachable, drops the unknown', async () => {
    const ids = [];
    for (let n = 1; n <= 4; n++) ids.push(await push.save(target(n), settings({ lang: n === 2 ? 'en' : 'uk' }), null, new Date()));
    const statuses: Record<string, number | 'throw'> = { 'device-1': 201, 'device-2': 410, 'device-3': 503, 'device-4': 'throw' };
    const seen: Request[] = [];
    const fetch = async (r: Request) => {
      seen.push(r);
      const s = statuses[r.url.split('/').pop()!]!;
      if (s === 'throw') throw new Error('offline');
      return new Response(null, { status: s });
    };
    const note = { kind: 'reminder' as const, date: '2026-12-10', interval: i(8, 12) };
    const jobs: PushJob[] = [...ids, 'no-such-sub'].map((subId) => ({ subId, note }));
    const now = at('2026-12-10', 7, 45);
    const outcomes = await deliver(jobs, { store: push, vapid: await vapid(), fetch, now, log: () => {} });

    expect(outcomes).toEqual(['ok', 'gone', 'retry', 'retry', 'dropped']);
    expect(seen).toHaveLength(4);
    expect(seen[0]!.headers.get('Authorization')).toMatch(/^vapid t=.+, k=.+$/);
    expect(seen[0]!.headers.get('TTL')).toBe('900');
    expect(push.subs.has(ids[1]!)).toBe(false); // 410 removed the subscription
    expect([...push.ok.keys()]).toEqual([ids[0]]);
  });
});

describe('push routes', () => {
  const deps = (): AppDeps => ({
    store: new MemoryStore(),
    book: AddressBook.decode(SAMPLE_TSV),
    now: () => at('2026-12-10', 12, 0),
    push: { store: push, vapidPublicKey: 'BPUBLIC' },
  });
  const ORIGIN = 'https://lampa.test';
  const req = (path: string, init: RequestInit & { cookie?: string; origin?: string | null } = {}) => {
    const headers = new Headers(init.headers);
    if (init.cookie) headers.set('Cookie', init.cookie);
    if (init.origin !== null) headers.set('Origin', init.origin ?? ORIGIN);
    return new Request(`${ORIGIN}${path}`, { ...init, headers });
  };
  const subscribe = (body: unknown, cookie = 'sq=3-1; lang=en; lead=15; quiet=1320-420', origin?: string | null) =>
    handle(req('/api/push/subscribe', { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' }, cookie, origin }), deps());
  const sub = (n: number) => ({ endpoint: target(n).endpoint, keys: KEYS });

  it('saves the subscription with the device’s settings and sets the HttpOnly cookie', async () => {
    const r = await subscribe(sub(1));
    expect(r.status).toBe(200);
    const cookie = r.headers.getSetCookie()[0]!;
    expect(cookie).toMatch(/^push=[0-9a-f-]{36}; Path=\/; Max-Age=\d+; SameSite=Lax; Secure; HttpOnly$/);
    const id = cookie.slice(5, 41);
    expect(push.subs.get(id)).toEqual({ id, ...target(1), subqueue: '3-1', lang: 'en', leadMin: 15, quiet: { from: 1320, to: 420 } });
  });

  it('is idempotent per endpoint, and a renewed endpoint replaces the device’s row', async () => {
    const id = (await subscribe(sub(1))).headers.getSetCookie()[0]!.slice(5, 41);
    await subscribe(sub(1));
    expect(push.subs.size).toBe(1);
    await subscribe(sub(2), `sq=3-1; push=${id}`);
    expect([...push.subs.values()].map((s) => [s.id, s.endpoint])).toEqual([[id, target(2).endpoint]]);
  });

  it('refuses other sites, a missing address and anything that is not a browser push service', async () => {
    expect((await subscribe(sub(1), 'sq=3-1', 'https://evil.example')).status).toBe(403);
    expect((await subscribe(sub(1), 'sq=3-1', null)).status).toBe(403);
    expect((await subscribe(sub(1), 'lang=en')).status).toBe(409);
    expect((await subscribe({ endpoint: 'https://evil.example/x', keys: KEYS })).status).toBe(400);
    expect((await subscribe({ endpoint: target(1).endpoint, keys: { p256dh: 'AAAA', auth: KEYS.auth } })).status).toBe(400);
    expect((await subscribe('nonsense')).status).toBe(400);
    expect(push.subs.size).toBe(0);
  });

  it('unsubscribe deletes the row and the cookie', async () => {
    const id = await push.save(target(1), settings(), null, new Date());
    const r = await handle(req('/api/push/subscribe', { method: 'DELETE', cookie: `push=${id}` }), deps());
    expect(r.status).toBe(200);
    expect(push.subs.size).toBe(0);
    expect(r.headers.getSetCookie()[0]).toMatch(/^push=; Path=\/; Max-Age=0/);
  });

  it('choosing another address, changing settings and forgetting all reach the subscription', async () => {
    const id = await push.save(target(1), settings(), null, new Date());
    const form = (path: string, fields: Record<string, string>) =>
      handle(req(path, { method: 'POST', body: new URLSearchParams(fields), cookie: `sq=3-1; push=${id}` }), deps());

    await form('/choose', { sq: '4-2', label: 'Львів' });
    expect(push.subs.get(id)!.subqueue).toBe('4-2');

    const r = await form('/settings', { lang: 'en', theme: 'system', lead: '30', quiet_from: '23:00', quiet_to: '06:30' });
    expect(push.subs.get(id)).toMatchObject({ lang: 'en', leadMin: 30, quiet: { from: 1380, to: 390 } });
    expect(r.headers.getSetCookie()).toEqual(expect.arrayContaining([expect.stringMatching(/^lead=30;/), expect.stringMatching(/^quiet=1380-390;/)]));

    await form('/settings', { lead: '0', quiet_from: '', quiet_to: '' });
    expect(push.subs.get(id)).toMatchObject({ leadMin: 0, quiet: null });

    await form('/forget', {});
    expect(push.subs.has(id)).toBe(false);
  });

  it('settings show the notification section; the first page links to it until notifications are on', async () => {
    const page = await (await handle(req('/settings', { cookie: 'sq=3-1; lead=15; quiet=1320-420' }), deps())).text();
    expect(page).toContain('id="notifications"');
    expect(page).toContain('value="15" checked');
    expect(page).toContain('<option value="22:00" selected>');
    expect(page).toContain('"vapidKey":"BPUBLIC"');
    expect(page).toContain('"push":false');

    expect(await (await handle(req('/', { cookie: 'sq=3-1' }), deps())).text()).toContain('href="/settings#notifications"');
    const id = await push.save(target(1), settings(), null, new Date());
    expect(await (await handle(req('/', { cookie: `sq=3-1; push=${id}` }), deps())).text()).not.toContain('#notifications');
    expect(await (await handle(req('/settings', { cookie: `sq=3-1; push=${id}` }), deps())).text()).toContain('"push":true');
  });

  it('reminders and quiet hours show only while notifications are on', async () => {
    const off = await (await handle(req('/settings', { cookie: 'sq=3-1' }), deps())).text();
    expect(off).toContain('<div data-push-more hidden>');
    // One "off" in the group: the reminder choice says "no reminder".
    expect(off).toContain('Не нагадувати');
    expect(off).not.toContain('>Вимкнено<');
    const id = await push.save(target(3), settings(), null, new Date());
    const on = await (await handle(req('/settings', { cookie: `sq=3-1; push=${id}` }), deps())).text();
    expect(on).toContain('<div data-push-more>');
  });

  it('quiet hours default to 23:00–07:00; clearing them turns them off', async () => {
    const page = (cookie: string) => handle(req('/settings', { cookie }), deps()).then((r) => r.text());
    const fresh = await page('sq=3-1');
    // 24-hour lists, not <input type="time">, which shows AM/PM in an English browser.
    expect(fresh).toMatch(/<select name="quiet_from"[^]*?<option value="23:00" selected>23:00<\/option>[^]*?<\/select>/);
    expect(fresh).toMatch(/<select name="quiet_to"[^]*?<option value="07:00" selected>07:00<\/option>/);
    expect(fresh).not.toContain('type="time"');

    const form = (fields: Record<string, string>) =>
      handle(req('/settings', { method: 'POST', body: new URLSearchParams(fields), cookie: 'sq=3-1' }), deps());
    const off = await form({ quiet_from: '', quiet_to: '' });
    expect(off.headers.getSetCookie()).toEqual(expect.arrayContaining([expect.stringMatching(/^quiet=off;/)]));
    expect(await page('sq=3-1; quiet=off')).toMatch(/name="quiet_from"[^>]*><option value="" selected>/);

    // Choosing the default hours again deletes the cookie.
    const back = await form({ quiet_from: '23:00', quiet_to: '07:00' });
    expect(back.headers.getSetCookie()).toEqual(expect.arrayContaining([expect.stringMatching(/^quiet=; .*Max-Age=0/)]));

    // A new subscription takes the default hours from a device without the cookie.
    const id = (await subscribe(sub(7), 'sq=3-1')).headers.getSetCookie()[0]!.slice(5, 41);
    expect(push.subs.get(id)?.quiet).toEqual({ from: 1380, to: 420 });
  });

  it('"hold back schedule changes too" is off by default and saved with the hours', async () => {
    const page = (cookie: string) => handle(req('/settings', { cookie }), deps()).then((r) => r.text());
    expect(await page('sq=3-1')).toMatch(/<input type="checkbox" name="quiet_changes">/);
    expect(await page('sq=3-1')).not.toContain('Зміни графіка надходять завжди');

    const id = await push.save(target(8), settings(), null, new Date());
    const form = (fields: Record<string, string>) =>
      handle(req('/settings', { method: 'POST', body: new URLSearchParams(fields), cookie: `sq=3-1; push=${id}` }), deps());
    const on = await form({ quiet_from: '23:00', quiet_to: '07:00', quiet_changes: 'on' });
    expect(on.headers.getSetCookie()).toEqual(expect.arrayContaining([expect.stringMatching(/^quiet=1380-420-c;/)]));
    expect(push.subs.get(id)?.quiet).toEqual({ from: 1380, to: 420, changes: true });
    expect(await page('sq=3-1; quiet=1380-420-c')).toMatch(/name="quiet_changes" checked>/);

    // Unticked: the box is not in the form, and the default hours delete the cookie again.
    const off = await form({ quiet_from: '23:00', quiet_to: '07:00' });
    expect(off.headers.getSetCookie()).toEqual(expect.arrayContaining([expect.stringMatching(/^quiet=; .*Max-Age=0/)]));
    expect(push.subs.get(id)?.quiet).toEqual({ from: 1380, to: 420 });
    // Without quiet hours there is nothing to hold back with.
    expect(await page('sq=3-1; quiet=off')).toMatch(/name="quiet_changes" disabled>/);
  });

  it('without VAPID keys there is no notification section', async () => {
    const page = await (await handle(req('/settings', { cookie: 'sq=3-1' }), { ...deps(), push: undefined })).text();
    expect(page).not.toContain('id="notifications"');
  });
});
