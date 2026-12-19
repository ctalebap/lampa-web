// Google sign-in through the routes (SPEC §8): accounts, the merge rules, push following the account.

import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AddressBook } from '../src/addresses/book';
import { handle, type AppDeps } from '../src/app';
import type { GoogleKey } from '../src/auth/google';
import type { PushSettings } from '../src/push/store';
import { SAMPLE_TSV } from './addresses.test';
import { MemoryPushStore } from './memoryPushStore';
import { MemoryStore } from './memoryStore';
import { MemoryUserStore } from './memoryUserStore';
import { CLIENT_ID, NOW, testGoogle } from './testGoogle';

const ORIGIN = 'https://lampa.test';
const SECRET = 'a-test-session-secret-of-32-chars!!';
const KEYS = { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' };
const LVIV = 'Львів, Городоцька 286б';
const STRYI = 'Стрий, Шевченка 1';

let google: Awaited<ReturnType<typeof testGoogle>>;
let push: MemoryPushStore;
let users: MemoryUserStore;
let deps: AppDeps;

beforeAll(async () => {
  google = await testGoogle();
});
beforeEach(() => {
  push = new MemoryPushStore();
  users = new MemoryUserStore(push);
  deps = {
    store: new MemoryStore(),
    book: AddressBook.decode(SAMPLE_TSV),
    now: () => NOW,
    push: { store: push, vapidPublicKey: 'BPUBLIC' },
    auth: { users, clientId: CLIENT_ID, secret: SECRET, keys: async () => [google.key as GoogleKey] },
  };
});

/** A browser: keeps the cookies the Worker sets, like a real one (HttpOnly ones included). */
class Device {
  jar = new Map<string, string>();
  constructor(cookies: Record<string, string> = {}) {
    for (const [k, v] of Object.entries(cookies)) this.jar.set(k, v);
  }
  async fetch(path: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set('Cookie', [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '));
    headers.set('Origin', ORIGIN);
    const r = await handle(new Request(`${ORIGIN}${path}`, { ...init, headers }), deps);
    for (const c of r.headers.getSetCookie()) {
      const [pair, ...attrs] = c.split('; ');
      const [k, v] = [pair!.slice(0, pair!.indexOf('=')), pair!.slice(pair!.indexOf('=') + 1)];
      if (attrs.includes('Max-Age=0')) this.jar.delete(k);
      else this.jar.set(k, v);
    }
    return r;
  }
  page(path: string) {
    return this.fetch(path).then((r) => r.text());
  }
  form(path: string, fields: Record<string, string> = {}) {
    return this.fetch(path, { method: 'POST', body: new URLSearchParams(fields) });
  }
  async signIn(sub = 'google-account-1'): Promise<{ status: number; conflict?: boolean }> {
    const credential = await google.sign(google.claims({ sub }));
    const r = await this.fetch('/api/auth/google', { method: 'POST', body: JSON.stringify({ credential }), headers: { 'Content-Type': 'application/json' } });
    return { status: r.status, ...((await r.json()) as { conflict?: boolean }) };
  }
  async subscribe(n: number) {
    const body = JSON.stringify({ endpoint: `https://fcm.googleapis.com/fcm/send/device-${n}`, keys: KEYS });
    return this.fetch('/api/push/subscribe', { method: 'POST', body, headers: { 'Content-Type': 'application/json' } });
  }
}

const withAddress = (sq: string, label: string, extra: Record<string, string> = {}) =>
  new Device({ sq, addr: encodeURIComponent(label), ...extra });

describe('signing in', () => {
  it('a first sign-in creates the account from this device’s settings; only the Google id is kept', async () => {
    const phone = withAddress('1-2', LVIV, { lang: 'en', lead: '15', quiet: '1320-420', theme: 'dark' });
    expect(await phone.signIn()).toEqual({ status: 200, ok: true, conflict: false });
    expect(phone.jar.get('session')).toMatch(/^[0-9a-f-]{36}\.\d+\.[\w-]{43}$/);

    const [account] = users.accounts.values();
    expect(account).toEqual({
      id: expect.any(String),
      sub: 'google-account-1',
      sq: '1-2',
      address: LVIV,
      lang: 'en',
      theme: 'dark',
      leadMin: 15,
      quiet: { from: 1320, to: 420 },
    });
    expect(await (await phone.fetch('/api/me')).json()).toEqual({ sq: '1-2', address: LVIV, lang: 'en', theme: 'dark', leadMin: 15, quiet: { from: 1320, to: 420 } });
  });

  it('another device then shows the account’s address and takes its settings into its cookies', async () => {
    await withAddress('1-2', LVIV, { lang: 'en' }).signIn();
    const laptop = new Device();
    expect(await laptop.signIn()).toMatchObject({ status: 200, conflict: false });
    const page = await laptop.page('/');
    expect(page).toContain(LVIV);
    expect(page).toContain('<html lang="en">');
    expect(laptop.jar.get('sq')).toBe('1-2');
    expect(decodeURIComponent(laptop.jar.get('addr')!)).toBe(LVIV);
  });

  it('an account without an address takes this device’s', async () => {
    await new Device().signIn();
    const phone = withAddress('3-1', STRYI);
    expect(await phone.signIn()).toMatchObject({ conflict: false });
    expect([...users.accounts.values()][0]).toMatchObject({ sq: '3-1', address: STRYI });
  });

  it('different addresses: the account’s applies until the question in settings is answered', async () => {
    await withAddress('1-2', LVIV).signIn();
    const other = withAddress('3-1', STRYI);
    expect(await other.signIn()).toMatchObject({ conflict: true });
    expect(other.jar.get('merge')).toBe('1');
    expect(await other.page('/')).toContain(LVIV);
    expect(other.jar.get('sq')).toBe('3-1'); // not overwritten while the question is open

    const settings = await other.page('/settings');
    expect(settings).toContain('В акаунті збережено адресу «Львів, Городоцька 286б», а на цьому пристрої вибрано «Стрий, Шевченка 1»');

    await other.form('/account/merge', { keep: 'device' });
    expect(other.jar.has('merge')).toBe(false);
    expect([...users.accounts.values()][0]).toMatchObject({ sq: '3-1', address: STRYI });
    expect(await other.page('/settings')).not.toContain('Яку залишити?');
  });

  it('keeping the account’s address brings this device in line', async () => {
    await withAddress('1-2', LVIV).signIn();
    const other = withAddress('3-1', STRYI);
    await other.signIn();
    await other.form('/account/merge', { keep: 'account' });
    await other.page('/');
    expect(other.jar.get('sq')).toBe('1-2');
    expect([...users.accounts.values()][0]).toMatchObject({ sq: '1-2' });
  });

  it('refuses forged tokens and other sites; a bad session cookie is dropped', async () => {
    const d = withAddress('1-2', LVIV);
    const other = await testGoogle();
    const forged = await other.sign(other.claims());
    const r = await d.fetch('/api/auth/google', { method: 'POST', body: JSON.stringify({ credential: forged }) });
    expect(r.status).toBe(401);
    const cross = await handle(
      new Request(`${ORIGIN}/api/auth/google`, { method: 'POST', body: JSON.stringify({ credential: await google.sign(google.claims()) }), headers: { Origin: 'https://evil.example' } }),
      deps,
    );
    expect(cross.status).toBe(403);
    expect(users.accounts.size).toBe(0);

    d.jar.set('session', 'aaaaaaaa-0000-4000-8000-000000000001.1796900000.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA');
    expect((await d.fetch('/api/me')).status).toBe(401);
    expect(d.jar.has('session')).toBe(false);
  });
});

describe('signed in', () => {
  it('settings and a new address reach the account and every linked subscription', async () => {
    const phone = withAddress('1-2', LVIV);
    await phone.subscribe(1);
    await phone.signIn();
    const laptop = new Device();
    await laptop.signIn();
    await laptop.subscribe(2);
    const subs = () => [...push.subs.values()].map((s): PushSettings & { id: string } => ({ id: s.id, subqueue: s.subqueue, lang: s.lang, leadMin: s.leadMin, quiet: s.quiet }));
    expect(subs().map((s) => s.subqueue)).toEqual(['1-2', '1-2']);

    await laptop.form('/settings', { lead: '30', lang: 'en' });
    await laptop.form('/choose', { sq: '4-2', label: 'Ходорів' });
    expect(subs().map(({ subqueue, lang, leadMin }) => [subqueue, lang, leadMin])).toEqual([
      ['4-2', 'en', 30],
      ['4-2', 'en', 30],
    ]);
    expect(await phone.page('/')).toContain('Ходорів');
  });

  it('signing out keeps this device’s settings and notifications, no longer tied to the account', async () => {
    const phone = withAddress('1-2', LVIV);
    await phone.subscribe(1);
    await phone.signIn();
    await phone.form('/account/logout');
    expect(phone.jar.has('session')).toBe(false);
    expect(phone.jar.get('sq')).toBe('1-2');
    expect(push.subs.size).toBe(1);
    expect([...push.users.values()]).toEqual([null]);

    // A later change on the account no longer reaches this device's subscription.
    const laptop = new Device();
    await laptop.signIn();
    await laptop.form('/choose', { sq: '6-1' });
    expect([...push.subs.values()][0]!.subqueue).toBe('1-2');
  });

  it('deleting the account removes it and the notifications on all its devices', async () => {
    const phone = withAddress('1-2', LVIV);
    await phone.subscribe(1);
    await phone.signIn();
    const laptop = new Device();
    await laptop.signIn();
    await laptop.subscribe(2);
    const stranger = withAddress('5-1', STRYI);
    await stranger.subscribe(3);

    await laptop.page('/'); // the laptop's cookies now hold the account's settings
    await laptop.form('/account/delete');
    expect(users.accounts.size).toBe(0);
    expect([...push.subs.values()].map((s) => s.endpoint)).toEqual(['https://fcm.googleapis.com/fcm/send/device-3']);
    expect(laptop.jar.has('session')).toBe(false);
    expect(laptop.jar.has('push')).toBe(false);
    expect(laptop.jar.get('sq')).toBe('1-2'); // the device's own settings stay
  });
});

describe('pages', () => {
  it('Google’s script is allowed and loaded only on the settings page, and only when signed out', async () => {
    const d = withAddress('1-2', LVIV);
    let r = await d.fetch('/settings');
    expect(r.headers.get('Content-Security-Policy')).toContain('https://accounts.google.com/gsi/client');
    expect(r.headers.get('Cross-Origin-Opener-Policy')).toBe('same-origin-allow-popups');
    const page = await r.text();
    expect(page).toContain('<script src="https://accounts.google.com/gsi/client" async id="gsi"></script>');
    expect(page).toContain(`"googleClientId":"${CLIENT_ID}"`);
    expect(page).toContain('id="google-button"');

    r = await d.fetch('/');
    expect(r.headers.get('Content-Security-Policy')).not.toContain('google');
    expect(await r.text()).not.toContain('accounts.google.com');

    await d.signIn();
    const signedIn = await d.page('/settings');
    expect(signedIn).not.toContain('accounts.google.com');
    expect(signedIn).toContain('action="/account/logout"');
    expect(signedIn).toContain('data-confirm=');
  });

  it('without sign-in configured there is no account group', async () => {
    deps = { ...deps, auth: undefined };
    const page = await withAddress('1-2', LVIV).page('/settings');
    expect(page).not.toContain('id="account"');
    expect(page).not.toContain('accounts.google.com');
  });
});
