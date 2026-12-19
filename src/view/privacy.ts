// The privacy page (SPEC §9): what is kept, where, and how to remove it. Worded for both languages here
// rather than in text.ts, since it is one long text and nothing else uses its parts.

import type { Lang, Strings } from '../text';
import { SOURCE_URL } from '../version';
import { esc } from './render';

/** Where to ask, report a wrong address or read the code: the repository, at the end of privacy and terms. */
export function renderContact(s: Strings): string {
  return `<p class="muted small center">${esc(s.contact)} <a class="link" href="${SOURCE_URL}/issues">${esc(s.issues)}</a>` +
    ` · <a class="link" href="${SOURCE_URL}">${esc(s.sourceCode)}</a></p>`;
}

interface Section {
  title: string;
  items: string[];
}

const UK: Section[] = [
  {
    title: 'На цьому пристрої',
    items: [
      'Вибрані підчерга й адреса, мова, тема, налаштування нагадувань і тихих годин зберігаються у файлах cookie цього сайту, щоб сторінка одразу відкривалася з вашим графіком.',
      'Якщо ввімкнено сповіщення або ви ввійшли, cookie містить ще номер підписки чи підписану сесію. Їх не видно скриптам сторінки.',
      'Немає реклами й cookie інших сайтів.',
    ],
  },
  {
    title: 'На сервері',
    items: [
      'Лише коли ввімкнено сповіщення: адреса доставки, яку видає браузер, ключі шифрування до неї, підчерга, мова, налаштування нагадувань і позначки про вже надіслані нагадування.',
      'Лише коли ви ввійшли через Google: ідентифікатор акаунта Google (без пошти, імені й фото) і ті самі налаштування, що й на пристрої, разом з адресою.',
      'Графіки відключень із energy.uz.gov.ua: вони однакові для всіх і не пов’язані з вами.',
      'Лічильники за день: скільки сповіщень надіслано і скільки не дійшло. Це лише числа, не прив’язані до жодного пристрою.',
    ],
  },
  {
    title: 'Чого не зберігаємо',
    items: [
      'Текст пошуку адреси не записується; зберігається лише те, що ви вибрали.',
      'Сайт працює на Cloudflare. IP-адреса використовується лише для того, щоб обмежити кількість запитів за хвилину, і не записується.',
    ],
  },
  {
    title: 'Інші сервіси',
    items: [
      'Сповіщення доставляє служба вашого браузера (Google, Mozilla, Apple чи Microsoft). Вміст сповіщення зашифрований для вашого пристрою.',
      'Кнопка входу через Google завантажується лише на сторінці налаштувань і лише поки ви не ввійшли.',
      'Cloudflare Web Analytics рахує відвідування сторінок: яку сторінку відкрито, з якої країни, з якого браузера й пристрою. Без cookie, без відстеження між сайтами; IP-адреса не зберігається.',
    ],
  },
  {
    title: 'Як видалити',
    items: [
      '«Вимкнути» сповіщення видаляє підписку цього пристрою.',
      '«Забути адресу» видаляє адресу й підписку цього пристрою.',
      '«Видалити акаунт» видаляє акаунт і підписки на всіх ваших пристроях.',
      'Підписку, яку служба браузера більше не приймає, сервер видаляє сам.',
    ],
  },
];

const EN: Section[] = [
  {
    title: 'On this device',
    items: [
      'Your subqueue and address, language, theme, reminder and quiet-hours settings are kept in this site’s cookies, so the page opens with your schedule straight away.',
      'With notifications on or when signed in, a cookie also holds the subscription number or a signed session. Page scripts cannot read them.',
      'No ads, no cookies from other sites.',
    ],
  },
  {
    title: 'On the server',
    items: [
      'Only with notifications on: the delivery address your browser gives out, its encryption keys, the subqueue, language, reminder settings, and marks for reminders already sent.',
      'Only when signed in with Google: your Google account id (no e-mail, name or photo) and the same settings as on the device, address included.',
      'The outage schedules from energy.uz.gov.ua: they are the same for everyone and not tied to you.',
      'Daily counters: how many notifications were sent and how many failed. They are plain numbers, not tied to any device.',
    ],
  },
  {
    title: 'What is not kept',
    items: [
      'What you type into the address search is not recorded; only what you choose is kept.',
      'The site runs on Cloudflare. Your IP address is used only to limit the number of requests per minute, and is not recorded.',
    ],
  },
  {
    title: 'Other services',
    items: [
      'Notifications are delivered by your browser’s push service (Google, Mozilla, Apple or Microsoft). Their content is encrypted for your device.',
      'Google’s sign-in button loads only on the settings page, and only while you are signed out.',
      'Cloudflare Web Analytics counts page visits: which page, from which country, browser and device. No cookies, no tracking across sites; your IP address is not stored.',
    ],
  },
  {
    title: 'How to remove it',
    items: [
      '“Turn off” notifications deletes this device’s subscription.',
      '“Forget address” deletes the address and this device’s subscription.',
      '“Delete account” deletes the account and the subscriptions on all your devices.',
      'A subscription the push service no longer accepts is deleted by the server.',
    ],
  },
];

const SECTIONS: Record<Lang, Section[]> = { uk: UK, en: EN };

export function renderPrivacyPage(s: Strings, back: string): string {
  const body = SECTIONS[s.lang]
    .map((sec) => `<div class="group"><h2>${esc(sec.title)}</h2><ul class="plain">${sec.items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul></div>`)
    .join('');
  return `<nav class="top"><a class="link back" href="${esc(back)}">← ${esc(s.back)}</a></nav>` +
    `<section class="settings privacy"><h1>${esc(s.privacy)}</h1>${body}${renderContact(s)}</section>`;
}
