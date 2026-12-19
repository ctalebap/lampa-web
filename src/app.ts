// HTTP routes (SPEC §5, §6). Static files in public/ are served by Cloudflare before this runs.

import type { AddressBook } from './addresses/book';
import { addDays, kyivDate } from './dates';
import type { HistoryStore } from './history/store';
import { decodeDayHours, intervalsFor, parseSubqueueId, type SubqueueId } from './model';
import { TokenError, verifyGoogleIdToken, type KeySource } from './auth/google';
import { SESSION_DAYS, readSession, signSession } from './auth/session';
import type { Account, AccountSettings, UserStore } from './auth/users';
import {
  COOKIE,
  MAX_LABEL,
  parseHhmm,
  parseLang,
  parseTheme,
  readCookies,
  readPrefs,
  setCookie,
  settingsCookies,
  type Prefs,
} from './prefs';
import type { PushSettings, PushStore } from './push/store';
import { b64urlDecode, isPushEndpoint, type PushTarget } from './push/webpush';
import type { ScheduleData } from './schedule/choice';
import { parseLead } from './schedule/reminders';
import { renderIcs } from './ics';
import { stringsFor, type Strings } from './text';
import { ASSET_VERSION } from './version';
import { renderPrivacyPage } from './view/privacy';
import { renderTermsPage } from './view/terms';
import { renderAddressPage, renderBanner, renderDisclaimer, renderSchedule, renderSettingsPage, esc, settingsLink, type AddressResult } from './view/render';

export interface AppDeps {
  store: Pick<HistoryStore, 'pageState' | 'days'>;
  book: AddressBook;
  now: () => Date;
  /** Absent when Web Push is not configured (no VAPID keys): the notification controls stay hidden. */
  push?: { store: PushStore; vapidPublicKey: string };
  /** Absent when Google sign-in is not configured: the site stays anonymous-only. */
  auth?: AuthDeps;
  /** Per-IP request limits (Workers rate limiting); absent locally and in tests unless set. */
  limits?: { search?: Limiter; write?: Limiter };
}

/** The part of Cloudflare's rate-limit binding used here. */
export interface Limiter {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface AuthDeps {
  users: UserStore;
  /** The OAuth client id from Google Cloud ("….apps.googleusercontent.com"). */
  clientId: string;
  /** Signs the session cookie. */
  secret: string;
  keys: KeySource;
}

/** Everything a route needs to know about the request. */
interface Ctx {
  request: Request;
  url: URL;
  deps: AppDeps;
  secure: boolean;
  /** What this device's cookies say. */
  device: Prefs;
  /** What applies: the account's settings when signed in, else the device's. */
  prefs: Prefs;
  account: Account | null;
  /** Signed in and the address on the account differs from the one this device had (§8 merge). */
  merging: boolean;
  s: Strings;
}

const SEARCH_LIMIT = 10;
const SUBQUEUE_PATH = /^\/([1-6]-[12])$/;
const API_SCHEDULE_PATH = /^\/api\/schedule\/([1-6]-[12])$/;
const ICS_PATH = /^\/ics\/([1-6]-[12])\.ics$/;
/** Past days the calendar feed keeps, so the last week's outages stay visible in the calendar. */
const ICS_PAST_DAYS = 7;

export async function handle(request: Request, deps: AppDeps): Promise<Response> {
  const url = new URL(request.url);
  const cookies = readCookies(request.headers.get('Cookie'));
  const device = readPrefs(cookies);
  const session = deps.auth ? await readSession(cookies.get(COOKIE.session), deps.now(), deps.auth.secret) : null;
  const account = session ? await deps.auth!.users.get(session.userId) : null;
  const prefs = account ? accountPrefs(account, device) : device;
  const merging =
    account !== null && cookies.get(COOKIE.merge) === '1' && device.sq !== null && account.sq !== null && !sameAddress(account, device);
  const ctx: Ctx = { request, url, deps, secure: url.protocol === 'https:', device, prefs, account, merging, s: stringsFor(prefs.lang) };

  const limited = await overLimit(ctx);
  if (limited) return limited;
  const response = await route(ctx);

  if (account && session) {
    // Rolling session; and the device's cookies follow the account, so a page rendered offline or after
    // sign-out shows the same. Not while a merge question is open: the device's address is one of the answers.
    if (session.renew) response.headers.append('Set-Cookie', setCookie(COOKIE.session, await signSession(account.id, deps.now(), deps.auth!.secret), ctx.secure, SESSION_DAYS * 86400));
    if (request.method === 'GET' && response.status === 200 && !merging && response.headers.get('Content-Type')?.startsWith('text/html')) {
      const want = settingsCookies(prefs);
      const have = settingsCookies(device);
      for (const [name, value] of Object.entries(want)) {
        if (value !== have[name]) response.headers.append('Set-Cookie', setCookie(name, value, ctx.secure));
      }
    }
  } else if (cookies.has(COOKIE.session)) {
    // A forged or expired session, or a deleted account.
    response.headers.append('Set-Cookie', setCookie(COOKIE.session, null, ctx.secure));
  }
  return response;
}

/**
 * Address searches and every write count against a per-IP limit (SPEC §9). Reads of the schedule do not:
 * they are cheap and the page re-reads them on its own.
 */
async function overLimit(ctx: Ctx): Promise<Response | null> {
  const { request, url, deps, s } = ctx;
  const search = request.method === 'GET' && (url.pathname === '/api/addresses' || (url.pathname === '/address' && url.searchParams.has('q')));
  const write = request.method === 'POST' || request.method === 'DELETE';
  const limiter = search ? deps.limits?.search : write ? deps.limits?.write : undefined;
  if (!limiter) return null;
  const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown';
  if ((await limiter.limit({ key: `${search ? 's' : 'w'}:${ip}` })).success) return null;
  const r = url.pathname.startsWith('/api/')
    ? json({ error: 'too many requests' }, 'no-store', 429)
    : html(document(s, ctx.prefs, s.tooManyRequests, `<nav class="top"><a class="link back" href="/">← ${esc(s.back)}</a></nav>` +
        `<section class="now"><h1>${esc(s.tooManyRequests)}</h1></section>`, null), 429);
  r.headers.set('Retry-After', '60');
  r.headers.set('Cache-Control', 'no-store');
  return r;
}

function sameAddress(a: { sq: SubqueueId | null; address: string | null }, b: { sq: SubqueueId | null; address: string | null }): boolean {
  return a.sq === b.sq && (a.address ?? '') === (b.address ?? '');
}

/** The account's settings, with this device's push id; an account without an address uses the device's. */
function accountPrefs(a: Account, device: Prefs): Prefs {
  const { id: _id, ...settings } = a;
  return { ...settings, sq: a.sq ?? device.sq, address: a.sq ? a.address : device.address, push: device.push };
}

async function route(ctx: Ctx): Promise<Response> {
  const { request, url, deps, prefs, s } = ctx;
  const path = url.pathname;

  if (request.method === 'GET' || request.method === 'HEAD') {
    let m: RegExpExecArray | null;
    if ((m = API_SCHEDULE_PATH.exec(path))) {
      const data = await scheduleData(deps, m[1] as SubqueueId);
      return json(data, 'public, max-age=60');
    }
    if (path === '/api/addresses') {
      return json(searchAddresses(deps.book, url.searchParams.get('q') ?? ''), 'public, max-age=3600');
    }
    if (path === '/api/me') return me(ctx);
    if ((m = ICS_PATH.exec(path))) return calendarFeed(ctx, m[1] as SubqueueId);
    if (path === '/terms') return html(document(s, prefs, `${s.terms} · Lampa`, renderTermsPage(s, '/'), { page: 'terms', lang: prefs.lang }));
    if (path === '/privacy') return html(document(s, prefs, `${s.privacy} · Lampa`, renderPrivacyPage(s, '/settings'), { page: 'privacy', lang: prefs.lang }));
    if (path === '/') {
      if (!prefs.sq) return addressPage(deps, '', prefs, s);
      return schedulePage(deps, prefs.sq, prefs.address, true, prefs, s);
    }
    if ((m = SUBQUEUE_PATH.exec(path))) {
      const sq = m[1] as SubqueueId;
      const mine = prefs.sq === sq;
      return schedulePage(deps, sq, mine ? prefs.address : null, mine, prefs, s);
    }
    if (path === '/address') return addressPage(deps, url.searchParams.get('q') ?? '', prefs, s);
    if (path === '/settings') return settingsPage(ctx);
  }

  if (path === '/api/push/subscribe') {
    if (request.method === 'POST') return subscribe(ctx);
    if (request.method === 'DELETE') return unsubscribe(ctx);
  }
  if (path === '/api/auth/google' && request.method === 'POST') return signIn(ctx);

  if (request.method === 'POST') {
    if (path === '/choose') return choose(ctx);
    if (path === '/settings') return saveSettings(ctx);
    if (path === '/forget') return forget(ctx);
    if (path === '/account/merge') return resolveMerge(ctx);
    if (path === '/account/logout') return signOut(ctx);
    if (path === '/account/delete') return deleteAccount(ctx);
  }

  return html(document(s, prefs, s.notFound, `<nav class="top"><span></span>${settingsLink(s)}</nav>` +
    `<section class="now"><h1>${esc(s.notFound)}</h1><p><a class="link" href="/">Lampa</a></p></section>`, null), 404);
}

export async function scheduleData(deps: AppDeps, sq: SubqueueId): Promise<ScheduleData> {
  const today = kyivDate(deps.now());
  const [state, stored] = await Promise.all([
    deps.store.pageState(),
    deps.store.days([addDays(today, -1), today, addDays(today, 1)]),
  ]);
  const days: ScheduleData['days'] = {};
  for (const [date, day] of [...stored].sort(([a], [b]) => (a < b ? -1 : 1))) {
    days[date] = intervalsFor(decodeDayHours(day.hoursJson), sq).map((i) => [i.start, i.end]);
  }
  return { subqueue: sq, days, fetchedAt: state.fetchedAt, checkedAt: state.checkedAt, error: state.errorKind };
}

export function searchAddresses(book: AddressBook, query: string): { total: number; results: AddressResult[] } {
  const hits = book.search(query.slice(0, 100));
  return {
    total: hits.length,
    results: hits.slice(0, SEARCH_LIMIT).map(({ entry, matched }) => ({ ...entry, matched })),
  };
}

async function schedulePage(deps: AppDeps, sq: SubqueueId, address: string | null, mine: boolean, prefs: Prefs, s: Strings) {
  const data = await scheduleData(deps, sq);
  const view = { data, address, mine, notifyLink: mine && !prefs.push && deps.push !== undefined };
  return html(document(s, prefs, 'Lampa', renderSchedule(view, deps.now(), s), { page: 'schedule', lang: prefs.lang, view }, false, renderBanner()));
}

function addressPage(deps: AppDeps, query: string, prefs: Prefs, s: Strings) {
  const { total, results } = searchAddresses(deps.book, query);
  const current = prefs.sq;
  return html(document(s, prefs, `${s.addressTitle} · Lampa`, renderAddressPage({ query, results, total, current }, s), {
    page: 'address',
    lang: prefs.lang,
  }));
}

/**
 * `/ics/<sq>.ics`: calendar apps send no cookies, so the language comes from `?lang=` (Ukrainian by default).
 * Published days from a week ago to tomorrow.
 */
async function calendarFeed(ctx: Ctx, sq: SubqueueId): Promise<Response> {
  const { deps, url } = ctx;
  const today = kyivDate(deps.now());
  const dates = Array.from({ length: ICS_PAST_DAYS + 2 }, (_, i) => addDays(today, i - ICS_PAST_DAYS));
  const [state, stored] = await Promise.all([deps.store.pageState(), deps.store.days(dates)]);
  const days = [...stored]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([date, day]): [typeof date, [number, number][]] => [date, intervalsFor(decodeDayHours(day.hoursJson), sq).map((i) => [i.start, i.end])]);
  const body = renderIcs({
    sq,
    days,
    stamp: state.fetchedAt ? new Date(state.fetchedAt) : deps.now(),
    origin: url.origin,
    s: stringsFor(parseLang(url.searchParams.get('lang')) ?? 'uk'),
  });
  return new Response(body, {
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': `inline; filename="lampa-${sq}.ics"`,
      'Cache-Control': 'public, max-age=300',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

/** The feed's links for the settings page; `?lang=en` only for English. */
function calendarLinks(url: URL, sq: SubqueueId, lang: Strings['lang']): { webcal: string; https: string; google: string } {
  const path = `/ics/${sq}.ics${lang === 'en' ? '?lang=en' : ''}`;
  const webcal = `webcal://${url.host}${path}`;
  // Google Calendar's subscribe page: `cid` takes the feed's address and asks to add it.
  const google = `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcal)}`;
  return { webcal, https: `${url.origin}${path}`, google };
}

function redirect(location: string, cookies: string[]): Response {
  const headers = new Headers({ Location: location });
  for (const c of cookies) headers.append('Set-Cookie', c);
  return new Response(null, { status: 303, headers });
}

async function settingsPage(ctx: Ctx): Promise<Response> {
  const { deps, prefs, device, account, s } = ctx;
  const pushOn = Boolean(prefs.push && deps.push && (await deps.push.store.get(prefs.push)));
  const google = deps.auth && !account ? deps.auth.clientId : null;
  const view = {
    ...prefs,
    pushAvailable: deps.push !== undefined,
    pushOn,
    account: {
      available: deps.auth !== undefined,
      signedIn: account !== null,
      merge: ctx.merging && account
        ? { account: account.address ?? s.subqueue(account.sq!), device: device.address ?? s.subqueue(device.sq!) }
        : null,
    },
    calendar: prefs.sq ? calendarLinks(ctx.url, prefs.sq, prefs.lang) : null,
  };
  return html(
    document(s, prefs, `${s.settings} · Lampa`, renderSettingsPage(view, s), {
      page: 'settings',
      lang: prefs.lang,
      push: pushOn,
      vapidKey: deps.push?.vapidPublicKey ?? null,
      hasAddress: prefs.sq !== null,
      googleClientId: google,
    }, google !== null),
    200,
    google !== null,
  );
}

/**
 * Saves a change everywhere it lives: the device's cookies, the account when signed in, and the push
 * subscriptions (every one of the account's, or this device's). Returns the cookies to set.
 */
async function save(ctx: Ctx, change: Partial<AccountSettings>): Promise<string[]> {
  const { deps, account, prefs } = ctx;
  if (account) await deps.auth!.users.update(account.id, change, deps.now());
  const push: Partial<PushSettings> = {};
  if (change.sq) push.subqueue = change.sq;
  if (change.lang) push.lang = change.lang;
  if (change.leadMin !== undefined) push.leadMin = change.leadMin;
  if (change.quiet !== undefined) push.quiet = change.quiet;
  if (deps.push && Object.keys(push).length > 0) {
    if (account) await deps.push.store.updateForUser(account.id, push);
    if (prefs.push) await deps.push.store.update(prefs.push, push);
  }
  const touched = cookieFields(change);
  return Object.entries(settingsCookies({ ...prefs, ...change }))
    .filter(([name]) => name in touched)
    .map(([name, value]) => setCookie(name, value, ctx.secure));
}

/** Which cookies a change touches. */
function cookieFields(change: Partial<AccountSettings>): Record<string, true> {
  const f: Record<string, true> = {};
  if (change.sq !== undefined) f[COOKIE.sq] = true;
  if (change.sq !== undefined || change.address !== undefined) f[COOKIE.address] = true;
  if (change.lang !== undefined) f[COOKIE.lang] = true;
  if (change.theme !== undefined) f[COOKIE.theme] = true;
  if (change.leadMin !== undefined) f[COOKIE.lead] = true;
  if (change.quiet !== undefined) f[COOKIE.quiet] = true;
  return f;
}

/** The address picker posts here; the choice is kept in cookies so the first page renders without a script. */
async function choose(ctx: Ctx): Promise<Response> {
  const form = await ctx.request.formData().catch(() => null);
  const sq = parseSubqueueId(form?.get('sq')?.toString());
  if (!sq) return new Response('Bad request', { status: 400 });
  const label = (form?.get('label')?.toString() ?? '').trim().slice(0, MAX_LABEL);
  // Notifications follow the new subqueue. A baseline reset: nothing is sent for the switch (RULES §5.1).
  const cookies = await save(ctx, { sq, address: label || null });
  // Choosing an address also answers an open merge question.
  if (ctx.account) cookies.push(setCookie(COOKIE.merge, null, ctx.secure));
  return redirect('/', cookies);
}

/**
 * Language, theme, reminder lead and quiet hours. Defaults delete their cookie (system theme, quiet hours
 * 23:00–07:00); clearing both quiet-hours fields turns them off.
 * A field missing from the form leaves its setting alone.
 */
async function saveSettings(ctx: Ctx): Promise<Response> {
  const form = await ctx.request.formData().catch(() => null);
  const field = (name: string) => form?.get(name)?.toString();
  const change: Partial<AccountSettings> = {};
  const lang = parseLang(field('lang'));
  const theme = parseTheme(field('theme'));
  const lead = parseLead(field('lead'));
  if (lang) change.lang = lang;
  if (theme) change.theme = theme;
  if (lead !== null) change.leadMin = lead;
  if (form?.has('quiet_from') || form?.has('quiet_to')) {
    const from = parseHhmm(field('quiet_from'));
    const to = parseHhmm(field('quiet_to'));
    // The checkbox is sent only when ticked; it goes with the hours, in the same form.
    const changes = field('quiet_changes') === 'on';
    change.quiet = from !== null && to !== null && from !== to ? (changes ? { from, to, changes } : { from, to }) : null;
  }
  return redirect('/settings', await save(ctx, change));
}

/**
 * "Забути адресу": drops the address (on the account too, when signed in) and this device's notifications;
 * language and theme stay.
 */
async function forget(ctx: Ctx): Promise<Response> {
  const { deps, device, account, secure } = ctx;
  if (device.push) await deps.push?.store.delete(device.push);
  if (account) await deps.auth!.users.update(account.id, { sq: null, address: null }, deps.now());
  return redirect('/', [
    setCookie(COOKIE.sq, null, secure),
    setCookie(COOKIE.address, null, secure),
    setCookie(COOKIE.push, null, secure),
    setCookie(COOKIE.merge, null, secure),
  ]);
}

/** The page's script calls these with fetch; a request from another site is refused. */
function sameOrigin(ctx: Ctx): boolean {
  return ctx.request.headers.get('Origin') === ctx.url.origin;
}

function readTarget(body: unknown): PushTarget | null {
  if (typeof body !== 'object' || body === null) return null;
  const b = body as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  const endpoint = typeof b.endpoint === 'string' ? b.endpoint : '';
  const p256dh = typeof b.keys?.p256dh === 'string' ? b.keys.p256dh : '';
  const auth = typeof b.keys?.auth === 'string' ? b.keys.auth : '';
  if (endpoint.length > 1000 || !isPushEndpoint(endpoint)) return null;
  try {
    const key = b64urlDecode(p256dh);
    if (key.length !== 65 || key[0] !== 4 || b64urlDecode(auth).length !== 16) return null;
  } catch {
    return null;
  }
  return { endpoint, p256dh, auth };
}

/**
 * Body: the browser's `PushSubscription` as JSON. The subscription follows the settings in force (the
 * account's when signed in), and its id goes into the HttpOnly `push` cookie.
 */
async function subscribe(ctx: Ctx): Promise<Response> {
  const { deps, prefs, account } = ctx;
  if (!deps.push) return json({ error: 'push is not configured' }, 'no-store', 503);
  if (!sameOrigin(ctx)) return json({ error: 'forbidden' }, 'no-store', 403);
  if (!prefs.sq) return json({ error: 'choose an address first' }, 'no-store', 409);
  const target = readTarget(await ctx.request.json().catch(() => null));
  if (!target) return json({ error: 'bad subscription' }, 'no-store', 400);
  const id = await deps.push.store.save(
    target,
    { subqueue: prefs.sq, lang: prefs.lang, leadMin: prefs.leadMin, quiet: prefs.quiet },
    prefs.push,
    deps.now(),
  );
  await deps.push.store.link(id, account?.id ?? null);
  const response = json({ ok: true }, 'no-store');
  response.headers.append('Set-Cookie', setCookie(COOKIE.push, id, ctx.secure));
  return response;
}

async function unsubscribe(ctx: Ctx): Promise<Response> {
  if (!sameOrigin(ctx)) return json({ error: 'forbidden' }, 'no-store', 403);
  if (ctx.device.push) await ctx.deps.push?.store.delete(ctx.device.push);
  const response = json({ ok: true }, 'no-store');
  response.headers.append('Set-Cookie', setCookie(COOKIE.push, null, ctx.secure));
  return response;
}

// --- Google sign-in (SPEC §8) ---

/**
 * Body: `{credential}`, the ID token from Google's button. A new account starts with this device's settings.
 * An existing account without an address takes this device's; when both have a different one, the account's
 * applies and settings ask which to keep. This device's notifications join the account.
 */
async function signIn(ctx: Ctx): Promise<Response> {
  const { deps, device, secure } = ctx;
  const auth = deps.auth;
  if (!auth) return json({ error: 'sign-in is not configured' }, 'no-store', 503);
  if (!sameOrigin(ctx)) return json({ error: 'forbidden' }, 'no-store', 403);
  const body = (await ctx.request.json().catch(() => null)) as { credential?: unknown } | null;
  const credential = typeof body?.credential === 'string' ? body.credential : '';
  let sub: string;
  try {
    ({ sub } = await verifyGoogleIdToken(credential, { clientId: auth.clientId, now: deps.now(), keys: auth.keys }));
  } catch (e) {
    if (!(e instanceof TokenError)) throw e;
    return json({ error: 'invalid token' }, 'no-store', 401);
  }

  const { push: _push, ...deviceSettings } = device;
  const { account, created } = await auth.users.findOrCreate(sub, deviceSettings, deps.now());
  let current = account;
  let conflict = false;
  if (!created && device.sq) {
    if (!account.sq) {
      await auth.users.update(account.id, { sq: device.sq, address: device.address }, deps.now());
      current = { ...account, sq: device.sq, address: device.address };
    } else if (!sameAddress(account, device)) {
      conflict = true;
    }
  }
  if (device.push && deps.push) {
    await deps.push.store.link(device.push, account.id);
    await deps.push.store.updateForUser(account.id, {
      ...(current.sq ? { subqueue: current.sq } : {}),
      lang: current.lang,
      leadMin: current.leadMin,
      quiet: current.quiet,
    });
  }
  const response = json({ ok: true, conflict }, 'no-store');
  response.headers.append('Set-Cookie', setCookie(COOKIE.session, await signSession(account.id, deps.now(), auth.secret), secure, SESSION_DAYS * 86400));
  if (conflict) response.headers.append('Set-Cookie', setCookie(COOKIE.merge, '1', secure, 86400));
  return response;
}

/** The answer to "which address to keep": `keep=account` or `keep=device`. */
async function resolveMerge(ctx: Ctx): Promise<Response> {
  const { account, device, secure } = ctx;
  if (!account) return redirect('/settings', []);
  const form = await ctx.request.formData().catch(() => null);
  const cookies = [setCookie(COOKIE.merge, null, secure)];
  if (form?.get('keep') === 'device' && device.sq) cookies.push(...(await save(ctx, { sq: device.sq, address: device.address })));
  // keep=account: nothing to write; the next page brings this device's cookies in line with the account.
  return redirect('/settings', cookies);
}

/** Signing out keeps this device's settings and notifications; they just stop following the account. */
async function signOut(ctx: Ctx): Promise<Response> {
  const { deps, device, secure } = ctx;
  if (device.push) await deps.push?.store.link(device.push, null);
  return redirect('/settings', [setCookie(COOKIE.session, null, secure), setCookie(COOKIE.merge, null, secure)]);
}

/** "Видалити акаунт": the account and every notification subscription linked to it, on all devices. */
async function deleteAccount(ctx: Ctx): Promise<Response> {
  const { deps, account, secure } = ctx;
  if (account) await deps.auth!.users.delete(account.id);
  return redirect('/settings', [
    setCookie(COOKIE.session, null, secure),
    setCookie(COOKIE.merge, null, secure),
    setCookie(COOKIE.push, null, secure),
  ]);
}

/** The signed-in account's settings, as JSON. */
function me(ctx: Ctx): Response {
  if (!ctx.account) return json({ error: 'not signed in' }, 'no-store', 401);
  const { id: _id, ...settings } = ctx.account;
  return json(settings, 'private, no-store');
}

/** Embedded JSON must not be able to close its script element. */
function bootJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

const THEME_COLOR = { light: '#F4E4BC', dark: '#2A1F17' } as const;

function document(s: Strings, prefs: Prefs, title: string, body: string, boot: unknown, google = false, before = ''): string {
  const forced = prefs.theme === 'system' ? null : prefs.theme;
  const themeMeta = forced
    ? `<meta name="color-scheme" content="${forced}">\n<meta name="theme-color" content="${THEME_COLOR[forced]}">`
    : `<meta name="color-scheme" content="light dark">\n` +
      `<meta name="theme-color" content="${THEME_COLOR.light}" media="(prefers-color-scheme: light)">\n` +
      `<meta name="theme-color" content="${THEME_COLOR.dark}" media="(prefers-color-scheme: dark)">`;
  return `<!DOCTYPE html>
<html lang="${s.lang}"${forced ? ` data-theme="${forced}"` : ''}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(title)}</title>
${themeMeta}
<link rel="icon" href="/lampa.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">
<link rel="manifest" href="/manifest.webmanifest">
<meta name="apple-mobile-web-app-title" content="Lampa">
<link rel="stylesheet" href="/style.css?v=${ASSET_VERSION}">
<script type="module" src="/app.js?v=${ASSET_VERSION}"></script>
${google ? '<script src="https://accounts.google.com/gsi/client" async id="gsi"></script>' : ''}
</head>
<body>
${before}<main id="app">
${body}
</main>
${renderDisclaimer(s)}
${boot ? `<script type="application/json" id="boot">${bootJson(boot)}</script>` : ''}
</body>
</html>`;
}

/**
 * Cloudflare Web Analytics (SPEC §9.1): Cloudflare adds its beacon script to each page, and the script
 * reports the visit, without cookies, to cloudflareinsights.com.
 */
const CF_BEACON = 'https://static.cloudflareinsights.com';
const CF_INSIGHTS = 'https://cloudflareinsights.com';

const CSP =
  `default-src 'self'; script-src 'self' ${CF_BEACON}; style-src 'self' 'unsafe-inline'; img-src 'self' data:; ` +
  `connect-src 'self' ${CF_INSIGHTS}; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`;

/** Google's sign-in script, button frame and its calls; allowed only on the settings page (SPEC §9). */
const CSP_GOOGLE =
  `default-src 'self'; script-src 'self' https://accounts.google.com/gsi/client ${CF_BEACON}; ` +
  "style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style; img-src 'self' data:; " +
  `frame-src https://accounts.google.com/gsi/; connect-src 'self' https://accounts.google.com/gsi/ ${CF_INSIGHTS}; ` +
  "base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

function html(body: string, status = 200, google = false): Response {
  return new Response(body, {
    status,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'private, no-cache',
      'Content-Security-Policy': google ? CSP_GOOGLE : CSP,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin',
      // Lets Google's sign-in popup report back to this page.
      ...(google ? { 'Cross-Origin-Opener-Policy': 'same-origin-allow-popups' } : {}),
    },
  });
}

function json(value: unknown, cacheControl: string, status = 200): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': cacheControl, 'X-Content-Type-Options': 'nosniff' },
  });
}
