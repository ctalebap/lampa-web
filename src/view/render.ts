// HTML for the first page and the address search. Plain strings, no DOM:
// the Worker renders it for the first paint and the browser re-renders it as time passes.

import { addDays, kyivDate, kyivMinuteOfDay } from '../dates';
import { ALL_SUBQUEUES, MINUTES_PER_DAY, intervalLabel, type Interval, type IsoDate, type SubqueueId } from '../model';
import { choose, intervalsOn, type Content, type ScheduleData } from '../schedule/choice';
import { ENERGY_URL } from '../source/energySource';
import { hhmmOf, type Theme } from '../prefs';
import { LEAD_TIMES, type LeadTime, type QuietHours } from '../schedule/reminders';
import { LANGUAGE_NAMES, Texts, type Lang, type Strings } from '../text';
import { SOURCE_URL } from '../version';

export function esc(text: string): string {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

export interface ScheduleView {
  data: ScheduleData;
  /** The saved address label, shown only when this subqueue is the saved one. */
  address: string | null;
  /** True when the shown subqueue is the one saved on this device. */
  mine: boolean;
  /** Set by the browser when it has no connection; the footer then says the data is the saved copy. */
  offline?: boolean;
  /** Shows "Сповіщення про зміни" under the footer: this is the saved subqueue and the device has none on. */
  notifyLink?: boolean;
}

/** Line icons from _inbox/lampa-icons.zip (16 × 16, drawn in the text colour). */
const icon = (size: number, body: string) =>
  `<svg class="ic" viewBox="0 0 16 16" width="${size}" height="${size}" fill="none" stroke="currentColor" ` +
  `stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const ICON = {
  settings: icon(20, '<path d="M2 5h7m3 0h2M2 11h2m3 0h7"/><circle cx="10.5" cy="5" r="1.5"/><circle cx="5.5" cy="11" r="1.5"/>'),
  address: icon(16, '<path d="M13 6.5c0 3.3-5 7-5 7s-5-3.7-5-7a5 5 0 0 1 10 0Z"/><circle cx="8" cy="6.5" r="1.5"/>'),
  share: icon(16, '<path d="M5 6.5H3v7h10v-7h-2M8 9V2m-2.5 2.5L8 2l2.5 2.5"/>'),
  verified: icon(16, '<circle cx="8" cy="8" r="6"/><path d="m5.25 8 1.75 1.75 3.75-3.5"/>'),
  info: icon(18, '<circle cx="8" cy="8" r="6"/><path d="M8 7.5v3.25m0-5.5h.01"/>'),
  /** GitHub's mark (Octicons mark-github, MIT), filled rather than drawn in lines. */
  github:
    '<svg class="ic" viewBox="0 0 16 16" width="18" height="18" fill="currentColor" aria-hidden="true">' +
    '<path d="M8 0c4.42 0 8 3.58 8 8a8.013 8.013 0 0 1-5.45 7.59c-.4.08-.55-.17-.55-.38 0-.27.01-1.13.01-2.2 ' +
    '0-.75-.25-1.23-.54-1.48 1.78-.2 3.65-.88 3.65-3.95 0-.88-.31-1.59-.82-2.15.08-.2.36-1.02-.08-2.12 0 0-.67-.22-2.2.82' +
    '-.64-.18-1.32-.27-2-.27-.68 0-1.36.09-2 .27-1.53-1.03-2.2-.82-2.2-.82-.44 1.1-.16 1.92-.08 2.12-.51.56-.82 1.28-.82 2.15 ' +
    '0 3.06 1.86 3.75 3.64 3.95-.23.2-.44.55-.51 1.07-.46.21-1.61.55-2.33-.66-.15-.24-.6-.83-1.23-.82-.67.01-.27.38.01.53' +
    '.34.19.73.9.82 1.13.16.45.68 1.31 2.69.94 0 .67.01 1.3.01 1.49 0 .21-.15.45-.55.38A7.995 7.995 0 0 1 0 8c0-4.42 ' +
    '3.58-8 8-8Z"/></svg>',
};

/** The settings link shown at the top right of every page. */
export function settingsLink(s: Strings): string {
  return `<a class="gear" href="/settings" aria-label="${esc(s.settings)}" title="${esc(s.settings)}">${ICON.settings}</a>`;
}

export function renderSchedule(v: ScheduleView, now: Date, s: Strings): string {
  const t = new Texts(s);
  const { content, staleSince } = choose(v.data, now);
  const today = kyivDate(now);
  return [
    renderPlace(v, s),
    renderNow(content, today, t),
    ...(content.kind === 'checking' || content.kind === 'couldntCheck'
      ? []
      : [renderDay(v.data, today, today, now, t), renderDay(v.data, addDays(today, 1), today, now, t)]),
    renderFooter(v.data, staleSince, now, t),
    v.notifyLink ? `<p class="notify"><a class="link" href="/settings#notifications">${esc(s.notifyLink)}</a></p>` : '',
    v.offline ? `<p class="muted offline">${esc(s.offlineNote)}</p>` : '',
  ].join('\n');
}

function renderPlace(v: ScheduleView, s: Strings): string {
  // With an address, its subqueue goes beside it as a small badge; the full label stays for screen readers.
  const where = v.mine && v.address
    ? `${esc(v.address)} <span class="sq" title="${esc(s.subqueue(v.data.subqueue))}">` +
      `<span class="sr-only">${esc(s.subqueue(v.data.subqueue))}</span><span aria-hidden="true">${esc(v.data.subqueue)}</span></span>`
    : esc(s.subqueue(v.data.subqueue));
  const makeMine = v.mine
    ? ''
    : `<form method="post" action="/choose" class="inline"><input type="hidden" name="sq" value="${esc(v.data.subqueue)}">` +
      `<button class="chip">${esc(s.makeMine)}</button></form>`;
  // The subqueue's own page is the link to share; the page script opens the share sheet or copies it.
  const share = `<a class="link icon-link" href="/${esc(v.data.subqueue)}" data-share>${ICON.share}${esc(s.share)}</a>`;
  return `<header class="place"><span class="where">${where}</span>` +
    `<a class="link icon-link" href="/address">${ICON.address}${esc(s.changeAddress)}</a>${share}${makeMine}${settingsLink(s)}</header>`;
}

/**
 * The (i) dialog beside the source link: an unofficial service, no liability for the actual power. A
 * popover, so it opens without the page script; it sits outside #app, which the script redraws each minute.
 */
export function renderDisclaimer(s: Strings): string {
  return `<div id="disclaimer" class="dialog" popover role="dialog" aria-labelledby="disclaimer-title">` +
    `<h2 id="disclaimer-title">${esc(s.disclaimerTitle)}</h2>` +
    `<p>${esc(s.disclaimerUnofficial)}</p><p>${esc(s.disclaimerNoLiability)}</p>` +
    `<p class="dialog-actions"><a class="link" href="/terms">${esc(s.terms)}</a>` +
    `<button type="button" class="chip primary" popovertarget="disclaimer" popovertargetaction="hide">${esc(s.disclaimerClose)}</button></p></div>`;
}

/**
 * The picture above the schedule (docs/BANNER.md). It sits outside #app, which the script redraws each minute.
 * Shown as a 4:1 strip; pulling the page down (or a tap) opens it to 4:3 and re-reads the data (src/client/main.ts).
 * Decorative, so no alt text.
 */
export function renderBanner(): string {
  return `<div class="banner" id="banner"><img src="/banner-645.webp" ` +
    `srcset="/banner-645.webp 645w, /banner-1290.webp 1290w" sizes="(min-width: 34rem) 34rem, 100vw" ` +
    `width="1290" height="968" alt="" decoding="async" fetchpriority="high">` +
    `<span class="spin" aria-hidden="true">↻</span></div>`;
}

function dayWord(date: IsoDate, today: IsoDate, t: Texts): string {
  const word = date === today ? t.s.today : date === addDays(today, 1) ? t.s.tomorrow : null;
  return word ? `${word} · ${t.header(date)}` : t.header(date);
}

function renderNow(c: Content, today: IsoDate, t: Texts): string {
  const s = t.s;
  let headline: string;
  let detail = '';
  let cls = c.kind;
  switch (c.kind) {
    case 'outage': {
      const start = intervalLabel(c.interval).slice(0, 5);
      const end = intervalLabel(c.interval).slice(6);
      // The date line above already says "Завтра", so the headline does not repeat it.
      headline = c.isCurrent ? s.offUntil(end) : s.offAt(start);
      detail = t.intervalLine(c.interval, c.laterCount);
      if (c.isCurrent) cls += ' current';
      break;
    }
    case 'noOutages': headline = s.noOutages; break;
    case 'noMoreToday': headline = s.noMoreToday; break;
    case 'notPublished': headline = s.notPublished; break;
    case 'couldntCheck': headline = s.couldntCheck; break;
    case 'checking': headline = s.checking; break;
  }
  return `<section class="now ${cls}"><p class="date">${esc(dayWord(c.date, today, t))}</p>` +
    `<h1>${esc(headline)}</h1>${detail ? `<p class="detail">${esc(detail)}</p>` : ''}</section>`;
}

function pct(min: number): string {
  return `${((min / MINUTES_PER_DAY) * 100).toFixed(2)}%`;
}

function renderDay(data: ScheduleData, date: IsoDate, today: IsoDate, now: Date, t: Texts): string {
  const intervals = intervalsOn(data, date);
  const head = `<h2>${esc(dayWord(date, today, t))}</h2>`;
  if (intervals === null) return `<section class="day">${head}<p class="muted">${esc(t.s.notPublished)}</p></section>`;

  const nowMin = date === today ? kyivMinuteOfDay(now) : -1;
  const state = (i: Interval) => (i.end <= nowMin ? 'past' : i.start <= nowMin ? 'current' : '');
  const segments = intervals
    .map((i) => `<span class="seg ${state(i)}" style="left:${pct(i.start)};width:${pct(i.end - i.start)}"></span>`)
    .join('');
  const marker = nowMin >= 0 ? `<span class="nowmark" style="left:${pct(nowMin)}"></span>` : '';
  const bar = `<div class="bar" aria-hidden="true">${segments}${marker}</div>` +
    '<div class="ticks" aria-hidden="true"><span>0</span><span>6</span><span>12</span><span>18</span><span>24</span></div>';
  if (intervals.length === 0) return `<section class="day">${head}${bar}<p class="muted">${esc(t.s.noOutages)}</p></section>`;

  const items = intervals.map((i) => `<li class="${state(i)}">${esc(t.intervalLine(i))}</li>`).join('');
  const total = intervals.reduce((sum, i) => sum + i.end - i.start, 0);
  return `<section class="day">${head}${bar}<ul class="intervals">${items}</ul>` +
    `<p class="total">${esc(t.s.total(t.duration(total)))}</p></section>`;
}

function renderFooter(data: ScheduleData, staleSince: string | null, now: Date, t: Texts): string {
  // A good recent check shows the tick; stale or never checked keeps the refresh arrow.
  const fresh = !staleSince && Boolean(data.fetchedAt);
  const check = staleSince
    ? t.s.staleData(t.checkTime(staleSince, now))
    : data.fetchedAt
      ? t.s.checkedAt(t.checkTime(data.fetchedAt, now))
      : t.s.refresh;
  return `<footer class="foot"><a class="refresh${staleSince ? ' stale' : ''}" href="" data-refresh ` +
    `title="${esc(t.s.refresh)}"><span class="icon">${fresh ? ICON.verified : '<span aria-hidden="true">↻</span>'}</span> <span class="label">${esc(check)}</span></a>` +
    `<span class="source"><a href="${esc(ENERGY_URL)}" rel="noopener" target="_blank">${esc(t.s.source)}</a>` +
    `<button type="button" class="info" popovertarget="disclaimer" aria-label="${esc(t.s.aboutSource)}" title="${esc(t.s.aboutSource)}">${ICON.info}</button></span></footer>`;
}

// --- Address search ---

/** One search hit as the API returns it. */
export interface AddressResult {
  subqueue: SubqueueId;
  settlement: string;
  street: string;
  houses: string;
  matched: string[];
}

export interface AddressView {
  query: string;
  results: AddressResult[];
  total: number;
  /** The saved subqueue, for the back link; null on first visit. */
  current: SubqueueId | null;
}

export function renderAddressPage(v: AddressView, s: Strings): string {
  const top = topBar(v.current ? '/' : null, s);
  const picker = ALL_SUBQUEUES.map(
    (sq) =>
      `<form method="post" action="/choose"><input type="hidden" name="sq" value="${sq}">` +
      `<button class="chip${sq === v.current ? ' selected' : ''}">${sq}</button></form>`,
  ).join('');
  return `${top}<section class="address"><h1>${esc(s.addressTitle)}</h1>` +
    `<form class="search" method="get" action="/address" role="search">` +
    `<input type="search" name="q" value="${esc(v.query)}" placeholder="${esc(s.addressHint)}" ` +
    `aria-label="${esc(s.addressHint)}" autocomplete="off" autofocus enterkeyhint="search">` +
    `<button>${esc(s.addressSearch)}</button></form>` +
    `<div id="results">${renderResults(v, s)}</div>` +
    `<details class="know"><summary>${esc(s.knowSubqueue)}</summary><div class="grid">${picker}</div></details>` +
    `</section>`;
}

/** A back link (when there is somewhere to go back to) and, unless `withSettings` is false, the settings link. */
function topBar(backHref: string | null, s: Strings, withSettings = true): string {
  const back = backHref ? `<a class="link back" href="${esc(backHref)}">← ${esc(s.back)}</a>` : '<span></span>';
  return `<nav class="top">${back}${withSettings ? settingsLink(s) : ''}</nav>`;
}

// --- Settings (SPEC §6.3) ---

export interface SettingsView {
  sq: SubqueueId | null;
  address: string | null;
  lang: Lang;
  theme: Theme;
  leadMin: LeadTime;
  quiet: QuietHours | null;
  /** Web Push is configured on the server. */
  pushAvailable: boolean;
  /** This device has a live subscription. */
  pushOn: boolean;
  account: {
    /** Google sign-in is configured on the server. */
    available: boolean;
    signedIn: boolean;
    /** Signed in with different addresses on the account and on this device: ask which to keep. */
    merge: { account: string; device: string } | null;
  };
  /** The calendar feed for the saved subqueue: the `webcal:` link calendar apps open, and the plain one. */
  calendar: { webcal: string; https: string; google: string } | null;
}

export function renderSettingsPage(v: SettingsView, s: Strings): string {
  const where = v.address ?? (v.sq ? s.subqueue(v.sq) : s.settingsNoAddress);
  const forget = v.sq
    ? `<form method="post" action="/forget"><button class="chip">${esc(s.forget)}</button></form>` +
      `<p class="muted small">${esc(s.forgetHint)}</p>`
    : '';
  const radio = (name: string, value: string, label: string, checked: boolean, lang?: Lang) =>
    `<label class="option"><input type="radio" name="${name}" value="${value}"${checked ? ' checked' : ''}>` +
    `<span${lang ? ` lang="${lang}"` : ''}>${esc(label)}</span></label>`;
  const langs = (Object.keys(LANGUAGE_NAMES) as Lang[]).map((l) => radio('lang', l, LANGUAGE_NAMES[l], l === v.lang, l)).join('');
  const themes = (
    [
      ['system', s.themeSystem],
      ['light', s.themeLight],
      ['dark', s.themeDark],
    ] as const
  )
    .map(([value, label]) => radio('theme', value, label, value === v.theme))
    .join('');
  return `${topBar('/', s, false)}<section class="settings"><h1>${esc(s.settings)}</h1>` +
    `<div class="group"><h2>${esc(s.settingsAddress)}</h2>` +
    `<p class="row"><span class="where">${esc(where)}</span><a class="link icon-link" href="/address">${ICON.address}${esc(s.changeAddress)}</a></p>` +
    `${forget}</div>` +
    (v.account.available ? renderAccount(v.account, s) : '') +
    `<form method="post" action="/settings" id="prefs">` +
    (v.pushAvailable ? renderNotifications(v, s, radio) : '') +
    `<fieldset class="group"><legend>${esc(s.settingsLanguage)}</legend>${langs}</fieldset>` +
    `<fieldset class="group"><legend>${esc(s.settingsTheme)}</legend>${themes}</fieldset>` +
    `<button class="save">${esc(s.save)}</button></form>` +
    (v.calendar ? renderCalendar(v.calendar, s) : '') +
    renderOpenSource(s) +
    `<p class="muted small center"><a class="link" href="/privacy">${esc(s.privacy)}</a> · <a class="link" href="/terms">${esc(s.terms)}</a></p></section>`;
}

/** Says the site is open source and links its repository, with GitHub's mark. */
function renderOpenSource(s: Strings): string {
  return `<div class="group" id="open-source"><h2>${esc(s.openSource)}</h2><p>${esc(s.openSourceText)}</p>` +
    `<p><a class="link icon-link" href="${SOURCE_URL}" rel="noopener">${ICON.github}${esc(s.openSourceLink)}</a></p></div>`;
}

/** The ICS feed: an alternative to notifications where push is missing (iPhone without Home Screen). */
function renderCalendar(c: NonNullable<SettingsView['calendar']>, s: Strings): string {
  return `<div class="group" id="calendar"><h2>${esc(s.calendar)}</h2><p>${esc(s.calendarHint)}</p>` +
    `<p class="buttons"><a class="chip" href="${esc(c.google)}" target="_blank" rel="noopener">${esc(s.calendarGoogle)}</a>` +
    `<a class="chip" href="${esc(c.webcal)}">${esc(s.calendarAdd)}</a></p>` +
    `<p class="muted small">${esc(s.calendarUrlHint)}</p>` +
    `<input class="copy" type="text" readonly value="${esc(c.https)}" aria-label="${esc(s.calendar)}"></div>`;
}

/** Sign-in state, the merge question after a first sign-in on this device, sign-out and delete. */
function renderAccount(a: SettingsView['account'], s: Strings): string {
  const merge = a.merge
    ? `<div class="merge"><p>${esc(s.mergeQuestion(a.merge.account, a.merge.device))}</p>` +
      `<form method="post" action="/account/merge" class="choices">` +
      `<button class="chip primary" name="keep" value="account">${esc(s.keepThis(a.merge.account))}</button>` +
      `<button class="chip" name="keep" value="device">${esc(s.keepThis(a.merge.device))}</button></form></div>`
    : '';
  const body = a.signedIn
    ? `<p>${esc(s.accountSignedIn)}</p>` +
      `<div class="choices"><form method="post" action="/account/logout"><button class="chip">${esc(s.signOut)}</button></form>` +
      `<form method="post" action="/account/delete" data-confirm="${esc(s.deleteAccountConfirm)}">` +
      `<button class="chip danger">${esc(s.deleteAccount)}</button></form></div>` +
      `<p class="muted small">${esc(s.deleteAccountHint)}</p>`
    : `<p>${esc(s.accountIntro)} <a class="link" href="/privacy">${esc(s.privacy)}</a></p>` +
      `<div id="google-button" class="google"></div>` +
      `<p class="muted small" data-signin-status hidden></p>`;
  return `<div class="group" id="account"><h2>${esc(s.account)}</h2>${merge}${body}</div>`;
}

/**
 * Turning notifications on needs the browser's Push API, so the buttons start hidden and the page script
 * shows the right one (or explains why there is none). Lead time and quiet hours are plain form fields.
 */
function renderNotifications(
  v: SettingsView,
  s: Strings,
  radio: (name: string, value: string, label: string, checked: boolean) => string,
): string {
  const leads = [0, ...LEAD_TIMES]
    .map((m) => radio('lead', String(m), m === 0 ? s.reminderOff : s.reminderBefore(m), m === v.leadMin))
    .join('');
  // A list rather than <input type="time">: the browser draws that in its own language, with AM/PM in English
  // ones. Every half hour, in 24-hour time, plus a saved value off that grid.
  const time = (name: string, minute: number | undefined) => {
    const minutes = Array.from({ length: 48 }, (_, i) => i * 30);
    if (minute !== undefined && !minutes.includes(minute)) minutes.push(minute), minutes.sort((a, b) => a - b);
    const options = minutes
      .map((m) => `<option value="${hhmmOf(m)}"${m === minute ? ' selected' : ''}>${hhmmOf(m)}</option>`)
      .join('');
    return `<select name="${name}" class="time" aria-label="${esc(name === 'quiet_from' ? s.quietFrom : s.quietTo)}">` +
      `<option value=""${minute === undefined ? ' selected' : ''}>—</option>${options}</select>`;
  };
  return `<fieldset class="group" id="notifications"><legend>${esc(s.notifications)}</legend>` +
    `<p class="status" data-push-status>${esc(v.pushOn ? s.notifyOn : s.notifyOff)}</p>` +
    `<p class="push-actions"><button type="button" class="chip primary" data-push="on" hidden>${esc(s.notifyEnable)}</button>` +
    `<button type="button" class="chip" data-push="off" hidden>${esc(s.notifyDisable)}</button></p>` +
    // Reminders and quiet hours only mean something with notifications on, so they show only then; the
    // script shows or hides them as the switch changes.
    `<div data-push-more${v.pushOn ? '' : ' hidden'}>` +
    `<h3>${esc(s.reminderLabel)}</h3>${leads}` +
    `<h3>${esc(s.quietLabel)}</h3><p class="quiet">${time('quiet_from', v.quiet?.from)} – ${time('quiet_to', v.quiet?.to)}</p>` +
    `<p class="muted small">${esc(s.quietHint)}</p>` +
    `<label class="option"><input type="checkbox" name="quiet_changes"${v.quiet?.changes ? ' checked' : ''}${v.quiet ? '' : ' disabled'}>` +
    `<span>${esc(s.quietChanges)}</span></label></div></fieldset>`;
}

/** The label saved for a chosen row: "Львів, Городоцька 286б". */
export function addressLabel(r: AddressResult): string {
  const base = `${r.settlement}, ${r.street}`;
  return r.matched.length > 0 ? `${base} ${r.matched.join(', ')}` : base;
}

export function renderResults(v: Pick<AddressView, 'query' | 'results' | 'total'>, s: Strings): string {
  if (v.query.trim() === '') return `<p class="muted">${esc(s.addressIntro)}</p>`;
  if (v.results.length === 0) return `<p class="muted">${esc(s.addressNone)}</p>`;
  const items = v.results
    .map(
      (r) =>
        `<li><form method="post" action="/choose"><input type="hidden" name="sq" value="${esc(r.subqueue)}">` +
        `<input type="hidden" name="label" value="${esc(addressLabel(r))}">` +
        // The subqueue on the right: since the list comes from the API, one house can be in several queues.
        `<button class="hit"><span class="text"><span class="street">${esc(`${r.settlement}, ${r.street}`)}</span>` +
        `<span class="houses">${esc(r.houses)}</span></span>` +
        `<span class="sq"><span class="sr-only">${esc(s.subqueue(r.subqueue))}</span><span aria-hidden="true">${esc(r.subqueue)}</span></span>` +
        `</button></form></li>`,
    )
    .join('');
  const more = v.total > v.results.length ? `<p class="muted">${esc(s.addressMore(v.total - v.results.length))}</p>` : '';
  return `<ul class="hits">${items}</ul>${more}`;
}
