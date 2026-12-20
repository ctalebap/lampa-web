// Display texts (RULES §5.4).
// Shared by the Worker and the browser.

import { dayMonth, kyivDate, kyivHhmm, weekdayIndex } from './dates';
import { intervalLabel, type Interval, type IsoDate } from './model';

export type Lang = 'uk' | 'en';

export interface Strings {
  lang: Lang;
  weekdays: readonly string[];
  h: (h: number) => string;
  m: (m: number) => string;
  hm: (h: number, m: number) => string;
  today: string;
  tomorrow: string;
  total: (d: string) => string;
  offUntil: (end: string) => string;
  offAt: (start: string) => string;
  noOutages: string;
  noMoreToday: string;
  notPublished: string;
  couldntCheck: string;
  checking: string;
  checkedAt: (t: string) => string;
  staleData: (t: string) => string;
  refresh: string;
  subqueue: (sq: string) => string;
  changeAddress: string;
  makeMine: string;
  addressTitle: string;
  addressHint: string;
  addressIntro: string;
  addressNone: string;
  addressMore: (n: number) => string;
  addressSearch: string;
  knowSubqueue: string;
  back: string;
  source: string;
  notFound: string;
  settings: string;
  settingsAddress: string;
  settingsNoAddress: string;
  settingsLanguage: string;
  settingsTheme: string;
  themeSystem: string;
  themeLight: string;
  themeDark: string;
  save: string;
  forget: string;
  forgetHint: string;
  offlineNote: string;
  // Notifications (RULES §5.7, §5.8; SPEC §7)
  changeTitle: (day: string) => string;
  changeAdded: (i: string) => string;
  changeCancelled: (i: string) => string;
  changeChanged: (from: string, to: string) => string;
  reminderText: (start: string, end: string, duration: string) => string;
  notifications: string;
  notifyEnable: string;
  notifyDisable: string;
  notifyOn: string;
  notifyOff: string;
  notifyDenied: string;
  notifyUnsupported: string;
  notifyIos: string;
  notifyNeedAddress: string;
  notifyFailed: string;
  notifyLink: string;
  reminderLabel: string;
  reminderOff: string;
  reminderBefore: (min: number) => string;
  quietLabel: string;
  quietHint: string;
  quietFrom: string;
  quietTo: string;
  quietChanges: string;
  // Google sign-in (SPEC §8)
  account: string;
  accountIntro: string;
  accountSignedIn: string;
  signOut: string;
  deleteAccount: string;
  deleteAccountHint: string;
  deleteAccountConfirm: string;
  mergeQuestion: (account: string, device: string) => string;
  keepThis: (label: string) => string;
  signInFailed: string;
  // Calendar feed and privacy page (step 6)
  icsName: (sq: string) => string;
  icsEvent: string;
  calendar: string;
  calendarHint: string;
  calendarAdd: string;
  calendarGoogle: string;
  calendarUrlHint: string;
  privacy: string;
  tooManyRequests: string;
  // Disclaimer, terms of use and sharing
  aboutSource: string;
  disclaimerTitle: string;
  disclaimerUnofficial: string;
  disclaimerNoLiability: string;
  disclaimerClose: string;
  terms: string;
  /** The contact line on the privacy and terms pages, before the issues link. */
  contact: string;
  issues: string;
  sourceCode: string;
  /** The "open source" group at the end of settings. */
  openSource: string;
  openSourceText: string;
  openSourceLink: string;
  share: string;
  shareText: (sq: string) => string;
  shareCopied: string;
}

/** Each language is named in itself, whatever the page language. */
export const LANGUAGE_NAMES: Record<Lang, string> = { uk: 'Українська', en: 'English' };

export const UK: Strings = {
  lang: 'uk',
  weekdays: ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Нд'],
  h: (h) => `${h} год`,
  m: (m) => `${m} хв`,
  hm: (h, m) => `${h} год ${m} хв`,
  today: 'Сьогодні',
  tomorrow: 'Завтра',
  total: (d) => `Разом: ${d}`,
  offUntil: (end) => `Світла немає до ${end}`,
  offAt: (start) => `Відключення о ${start}`,
  noOutages: 'Відключень немає',
  noMoreToday: 'На сьогодні більше немає',
  notPublished: 'Графік ще не опубліковано',
  couldntCheck: 'Не вдалося перевірити',
  checking: 'Перевіряю…',
  checkedAt: (t) => `Перевірено ${t}`,
  staleData: (t) => `Не вдалося перевірити · дані ${t}`,
  refresh: 'Оновити',
  subqueue: (sq) => `Підчерга ${sq}`,
  changeAddress: 'Змінити',
  makeMine: 'Зробити моєю',
  addressTitle: 'Ваша адреса',
  addressHint: 'Вулиця, населений пункт, будинок',
  addressIntro:
    'Почніть вводити назву вулиці чи населеного пункту, можна з номером будинку, і виберіть свій рядок. ' +
    'У списку лише адреси, які живить Укрзалізниця.',
  addressNone:
    'Адресу не знайдено. Спробуйте коротше: лише вулицю або населений пункт. ' +
    'Якщо адреси немає в списку, графік Укрзалізниці, ймовірно, її не стосується.',
  addressMore: (n) => `І ще ${n}. Уточніть запит, наприклад додайте номер будинку.`,
  addressSearch: 'Знайти',
  knowSubqueue: 'Я знаю свою підчергу',
  back: 'Назад',
  source: 'Джерело: energy.uz.gov.ua',
  notFound: 'Сторінку не знайдено',
  settings: 'Налаштування',
  settingsAddress: 'Адреса',
  settingsNoAddress: 'Не вибрано',
  settingsLanguage: 'Мова',
  settingsTheme: 'Тема',
  themeSystem: 'Як у системі',
  themeLight: 'Світла',
  themeDark: 'Темна',
  save: 'Зберегти',
  forget: 'Забути адресу',
  forgetHint: 'Адреса зберігається лише на цьому пристрої, у файлі cookie.',
  offlineNote: 'Немає з’єднання. Показано збережені дані.',
  changeTitle: (day) => `Графік на ${day} змінено`,
  changeAdded: (i) => `Додано: ${i}`,
  changeCancelled: (i) => `Скасовано: ${i}`,
  changeChanged: (a, b) => `Змінено: ${a} → ${b}`,
  reminderText: (start, end, d) => `О ${start} відключення до ${end} (${d})`,
  notifications: 'Сповіщення',
  notifyEnable: 'Увімкнути сповіщення',
  notifyDisable: 'Вимкнути',
  notifyOn: 'Увімкнено на цьому пристрої: ви дізнаєтеся про зміни графіка.',
  notifyOff: 'Увімкніть, щоб дізнаватися про зміни графіка. Потім тут можна налаштувати нагадування й тихі години.',
  notifyDenied:
    'Браузер заборонив сповіщення для цього сайту. Дозвольте їх у налаштуваннях сайту (значок ліворуч від адреси) і поверніться сюди.',
  notifyUnsupported: 'Цей браузер не підтримує сповіщення.',
  notifyIos: 'На iPhone сповіщення працюють, лише коли Lampa додано на початковий екран: «Поділитися» → «На початковий екран». Відкрийте Lampa звідти.',
  notifyNeedAddress: 'Спершу виберіть адресу.',
  notifyFailed: 'Не вдалося ввімкнути сповіщення. Спробуйте ще раз.',
  notifyLink: 'Сповіщення про зміни',
  reminderLabel: 'Нагадування перед відключенням',
  reminderOff: 'Не нагадувати',
  reminderBefore: (m) => `За ${m} хв`,
  quietLabel: 'Тихі години',
  quietHint: 'У цей час нагадування не надходять.',
  quietFrom: 'Тихі години: початок',
  quietTo: 'Тихі години: кінець',
  quietChanges: 'Зміни графіка в тихі години теж не надсилати',
  account: 'Акаунт',
  accountIntro:
    'Увійдіть через Google, щоб адреса й налаштування були однакові на всіх ваших пристроях. ' +
    'Зберігається лише ідентифікатор акаунта Google: без пошти, імені й фото. Без входу все працює так само.',
  accountSignedIn: 'Ви ввійшли через Google. Адреса й налаштування однакові на всіх пристроях, де ви ввійшли.',
  signOut: 'Вийти',
  deleteAccount: 'Видалити акаунт',
  deleteAccountHint: 'Видаляє акаунт і сповіщення на всіх ваших пристроях. Налаштування на цьому пристрої залишаться.',
  deleteAccountConfirm: 'Видалити акаунт? Сповіщення на всіх ваших пристроях вимкнуться.',
  mergeQuestion: (a, d) => `В акаунті збережено адресу «${a}», а на цьому пристрої вибрано «${d}». Яку залишити?`,
  keepThis: (label) => `Залишити «${label}»`,
  signInFailed: 'Не вдалося ввійти. Спробуйте ще раз.',
  icsName: (sq) => `Lampa · відключення ${sq}`,
  icsEvent: 'Відключення світла',
  calendar: 'Календар',
  calendarHint: 'Відключення можна бачити в календарі телефона чи комп’ютера. Календар підписується на графік і оновлюється сам.',
  calendarAdd: 'Календар iPhone чи Outlook',
  calendarGoogle: 'Додати в Google Календар',
  calendarUrlHint: 'Або додайте вручну: у Google Календарі «Інші календарі» → «З URL-адреси», і вставте це посилання:',
  privacy: 'Приватність',
  tooManyRequests: 'Забагато запитів. Спробуйте за хвилину.',
  aboutSource: 'Про дані',
  disclaimerTitle: 'Неофіційний сервіс',
  disclaimerUnofficial: 'Lampa — неофіційний сервіс. Він не пов’язаний з АТ «Укрзалізниця» і лише показує графік, опублікований на energy.uz.gov.ua.',
  disclaimerNoLiability: 'Ми не відповідаємо за те, коли світло насправді є чи його немає. Графік можуть змінити, а ми можемо показати його із запізненням чи з помилкою. Перевіряйте на energy.uz.gov.ua.',
  disclaimerClose: 'Зрозуміло',
  terms: 'Умови користування',
  contact: 'Питання, помилки чи неправильна адреса:',
  issues: 'напишіть на GitHub',
  sourceCode: 'Вихідний код',
  openSource: 'Відкритий код',
  openSourceText: 'Lampa — вільна програма з відкритим кодом (ліцензія MIT). Код, помилки й побажання — на GitHub.',
  openSourceLink: 'Lampa на GitHub',
  share: 'Поділитися',
  shareText: (sq) => `Графік відключень світла, підчерга ${sq}`,
  shareCopied: 'Посилання скопійовано',
};

export const EN: Strings = {
  lang: 'en',
  weekdays: ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'],
  h: (h) => `${h} h`,
  m: (m) => `${m} min`,
  hm: (h, m) => `${h} h ${m} min`,
  today: 'Today',
  tomorrow: 'Tomorrow',
  total: (d) => `Total: ${d}`,
  offUntil: (end) => `No power until ${end}`,
  offAt: (start) => `Outage at ${start}`,
  noOutages: 'No outages',
  noMoreToday: 'No more today',
  notPublished: 'Schedule not published yet',
  couldntCheck: "Couldn't check",
  checking: 'Checking…',
  checkedAt: (t) => `Checked ${t}`,
  staleData: (t) => `Couldn't check · data from ${t}`,
  refresh: 'Refresh',
  subqueue: (sq) => `Subqueue ${sq}`,
  changeAddress: 'Change',
  makeMine: 'Make it mine',
  addressTitle: 'Your address',
  addressHint: 'Street, town, house number',
  addressIntro:
    'Start typing a street or town name, optionally with a house number, and pick your row. ' +
    'The list holds only addresses supplied by Ukrzaliznytsia.',
  addressNone:
    'Address not found. Try something shorter: just the street or the town. ' +
    "If the address is not on the list, the Ukrzaliznytsia schedule probably doesn't apply to it.",
  addressMore: (n) => `And ${n} more. Narrow it down, for example with a house number.`,
  addressSearch: 'Search',
  knowSubqueue: 'I know my subqueue',
  back: 'Back',
  source: 'Source: energy.uz.gov.ua',
  notFound: 'Page not found',
  settings: 'Settings',
  settingsAddress: 'Address',
  settingsNoAddress: 'Not chosen',
  settingsLanguage: 'Language',
  settingsTheme: 'Theme',
  themeSystem: 'Same as system',
  themeLight: 'Light',
  themeDark: 'Dark',
  save: 'Save',
  forget: 'Forget the address',
  forgetHint: 'The address is kept only on this device, in a cookie.',
  offlineNote: 'No connection. Showing saved data.',
  changeTitle: (day) => `Schedule for ${day} changed`,
  changeAdded: (i) => `Added: ${i}`,
  changeCancelled: (i) => `Cancelled: ${i}`,
  changeChanged: (a, b) => `Changed: ${a} → ${b}`,
  reminderText: (start, end, d) => `Outage at ${start} until ${end} (${d})`,
  notifications: 'Notifications',
  notifyEnable: 'Turn on notifications',
  notifyDisable: 'Turn off',
  notifyOn: 'On for this device: you will hear about schedule changes.',
  notifyOff: 'Turn them on to hear about schedule changes. Then you can set reminders and quiet hours here.',
  notifyDenied:
    'The browser has blocked notifications for this site. Allow them in the site settings (the icon left of the address) and come back here.',
  notifyUnsupported: 'This browser does not support notifications.',
  notifyIos: 'On iPhone, notifications work only when Lampa is on the Home Screen: Share → Add to Home Screen. Then open Lampa from there.',
  notifyNeedAddress: 'Choose an address first.',
  notifyFailed: 'Could not turn on notifications. Please try again.',
  notifyLink: 'Change notifications',
  reminderLabel: 'Reminder before an outage',
  reminderOff: 'No reminder',
  reminderBefore: (m) => `${m} min before`,
  quietLabel: 'Quiet hours',
  quietHint: 'No reminders during these hours.',
  quietFrom: 'Quiet hours start',
  quietTo: 'Quiet hours end',
  quietChanges: 'Hold back schedule changes during quiet hours too',
  account: 'Account',
  accountIntro:
    'Sign in with Google to have the same address and settings on all your devices. ' +
    'Only your Google account id is kept: no e-mail, name or photo. Everything works without signing in too.',
  accountSignedIn: 'You are signed in with Google. The address and settings are the same on every device where you sign in.',
  signOut: 'Sign out',
  deleteAccount: 'Delete account',
  deleteAccountHint: 'Deletes the account and the notifications on all your devices. The settings on this device stay.',
  deleteAccountConfirm: 'Delete the account? Notifications on all your devices will stop.',
  mergeQuestion: (a, d) => `Your account has the address “${a}”, and this device has “${d}”. Which one to keep?`,
  keepThis: (label) => `Keep “${label}”`,
  signInFailed: 'Could not sign in. Please try again.',
  icsName: (sq) => `Lampa · outages ${sq}`,
  icsEvent: 'Power outage',
  calendar: 'Calendar',
  calendarHint: 'See the outages in your phone’s or computer’s calendar. The calendar subscribes to the schedule and updates itself.',
  calendarAdd: 'iPhone or Outlook calendar',
  calendarGoogle: 'Add to Google Calendar',
  calendarUrlHint: 'Or add it by hand: in Google Calendar, “Other calendars” → “From URL”, and paste this link:',
  privacy: 'Privacy',
  tooManyRequests: 'Too many requests. Please try again in a minute.',
  aboutSource: 'About the data',
  disclaimerTitle: 'Unofficial service',
  disclaimerUnofficial: 'Lampa is an unofficial service. It is not affiliated with Ukrzaliznytsia and only shows the schedule published on energy.uz.gov.ua.',
  disclaimerNoLiability: 'We are not responsible for when the power is actually on or off. The schedule can change, and we may show it late or wrongly. Check energy.uz.gov.ua.',
  disclaimerClose: 'Got it',
  terms: 'Terms of use',
  contact: 'Questions, bugs or a wrong address:',
  issues: 'write on GitHub',
  sourceCode: 'Source code',
  openSource: 'Open source',
  openSourceText: 'Lampa is free, open source software (MIT license). The code, bug reports and suggestions are on GitHub.',
  openSourceLink: 'Lampa on GitHub',
  share: 'Share',
  shareText: (sq) => `Power outage schedule, subqueue ${sq}`,
  shareCopied: 'Link copied',
};

export function stringsFor(lang: Lang): Strings {
  return lang === 'en' ? EN : UK;
}

const SEP = ' · ';

export class Texts {
  constructor(readonly s: Strings) {}

  /** "4 год", "1 год 30 хв", "30 хв". */
  duration(minutes: number): string {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    if (h > 0 && m > 0) return this.s.hm(h, m);
    if (h > 0) return this.s.h(h);
    return this.s.m(m);
  }

  /** "Пн 30.11" / "Mo 30.11". */
  header(date: IsoDate): string {
    return `${this.s.weekdays[weekdayIndex(date)]} ${dayMonth(date)}`;
  }

  /** "08:00–12:00 · 4 год · +2"; the "+N" part is omitted when `laterCount` is 0. */
  intervalLine(i: Interval, laterCount = 0): string {
    let line = intervalLabel(i) + SEP + this.duration(i.end - i.start);
    if (laterCount > 0) line += `${SEP}+${laterCount}`;
    return line;
  }

  /** A check time: "09:15" today, else "30.11 09:15". */
  checkTime(iso: string, now: Date): string {
    const then = new Date(iso);
    const t = kyivHhmm(then);
    return kyivDate(then) === kyivDate(now) ? t : `${dayMonth(kyivDate(then))} ${t}`;
  }
}
