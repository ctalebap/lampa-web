// What a visitor chose on this device (SPEC §6.3, §6.4). Kept in first-party cookies so the Worker
// renders the right page, language and theme on the first paint.

import { parseSubqueueId, type SubqueueId } from './model';
import { parseLead, type LeadTime, type QuietHours } from './schedule/reminders';
import type { Lang } from './text';

export type Theme = 'system' | 'light' | 'dark';

export interface Prefs {
  sq: SubqueueId | null;
  /** The saved address label; null when only a subqueue was picked. */
  address: string | null;
  lang: Lang;
  theme: Theme;
  /** Reminder lead in minutes; 0 = off (the default). */
  leadMin: LeadTime;
  quiet: QuietHours | null;
  /** This device's push subscription id (SPEC §7); null when notifications are off. */
  push: string | null;
}

export const COOKIE = {
  sq: 'sq',
  address: 'addr',
  lang: 'lang',
  theme: 'theme',
  lead: 'lead',
  quiet: 'quiet',
  push: 'push',
  /** Signed session (src/auth/session.ts). */
  session: 'session',
  /** Set at sign-in when the account and this device had different addresses; cleared once one is chosen. */
  merge: 'merge',
} as const;

/** Cookies the page's scripts must not read: they let the Worker act for this device or account. */
const HTTP_ONLY: ReadonlySet<string> = new Set([COOKIE.push, COOKIE.session]);
export const COOKIE_MAX_AGE = 400 * 24 * 3600; // the longest browsers keep a cookie
export const MAX_LABEL = 160;

export function parseLang(value: string | null | undefined): Lang | null {
  return value === 'uk' || value === 'en' ? value : null;
}

export function parseTheme(value: string | null | undefined): Theme | null {
  return value === 'system' || value === 'light' || value === 'dark' ? value : null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function parsePushId(value: string | null | undefined): string | null {
  return value && UUID.test(value) ? value : null;
}

/** "22:30" → 1350; null for anything else. */
export function parseHhmm(value: string | null | undefined): number | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value?.trim() ?? '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

export function hhmmOf(minute: number): string {
  return `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
}

/** Quiet hours when the visitor has not chosen any: 23:00 to 07:00. */
export const DEFAULT_QUIET: QuietHours = { from: 23 * 60, to: 7 * 60 };

/**
 * The `quiet` cookie: "1320-420" (22:00 to 07:00), "1320-420-c" when schedule changes wait too, or "off"
 * for none. No cookie, or a bad value, means the default hours.
 */
export function parseQuiet(value: string | null | undefined): QuietHours | null {
  if (value === 'off') return null;
  const m = /^(\d{1,4})-(\d{1,4})(-c)?$/.exec(value ?? '');
  if (!m) return DEFAULT_QUIET;
  const from = Number(m[1]);
  const to = Number(m[2]);
  if (from >= 1440 || to >= 1440 || from === to) return DEFAULT_QUIET;
  return m[3] ? { from, to, changes: true } : { from, to };
}

/** The cookie for these hours: "off" for none; the default (23:00–07:00, changes always come) deletes it. */
export function quietCookie(q: QuietHours | null): string | null {
  if (!q) return 'off';
  if (q.from === DEFAULT_QUIET.from && q.to === DEFAULT_QUIET.to && !q.changes) return null;
  return `${q.from}-${q.to}${q.changes ? '-c' : ''}`;
}

export function readCookies(cookieHeader: string | null): Map<string, string> {
  const cookies = new Map<string, string>();
  for (const part of (cookieHeader ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) cookies.set(part.slice(0, i).trim(), part.slice(i + 1).trim());
  }
  return cookies;
}

/** Reads the cookies; a missing or bad value falls back to the default (Ukrainian, system theme). */
export function readPrefs(cookies: ReadonlyMap<string, string>): Prefs {
  let address: string | null = null;
  try {
    const raw = cookies.get(COOKIE.address);
    address = raw ? decodeURIComponent(raw).slice(0, MAX_LABEL) : null;
  } catch {
    address = null;
  }
  return {
    sq: parseSubqueueId(cookies.get(COOKIE.sq)),
    address,
    lang: parseLang(cookies.get(COOKIE.lang)) ?? 'uk',
    theme: parseTheme(cookies.get(COOKIE.theme)) ?? 'system',
    leadMin: parseLead(cookies.get(COOKIE.lead)) ?? 0,
    quiet: parseQuiet(cookies.get(COOKIE.quiet)),
    push: parsePushId(cookies.get(COOKIE.push)),
  };
}

/** A `Set-Cookie` value; `null` deletes the cookie. */
export function setCookie(name: string, value: string | null, secure: boolean, maxAgeS = COOKIE_MAX_AGE): string {
  const maxAge = value === null ? 0 : maxAgeS;
  const httpOnly = HTTP_ONLY.has(name) ? '; HttpOnly' : '';
  return `${name}=${value ?? ''}; Path=/; Max-Age=${maxAge}; SameSite=Lax${secure ? '; Secure' : ''}${httpOnly}`;
}

/** The cookie values that store these settings (null = no cookie, the default). */
export function settingsCookies(p: Omit<Prefs, 'push'>): Record<string, string | null> {
  return {
    [COOKIE.sq]: p.sq,
    [COOKIE.address]: p.sq && p.address ? encodeURIComponent(p.address) : null,
    [COOKIE.lang]: p.lang,
    [COOKIE.theme]: p.theme === 'system' ? null : p.theme,
    [COOKIE.lead]: p.leadMin === 0 ? null : String(p.leadMin),
    [COOKIE.quiet]: quietCookie(p.quiet),
  };
}
