// The terms of use (SPEC §9): an unofficial service, no liability for the actual power supply. Worded for
// both languages here, like the privacy page. The first section repeats the (i) dialog's two paragraphs.

import { stringsFor, type Lang, type Strings } from '../text';
import { renderContact } from './privacy';
import { esc } from './render';

interface Section {
  title: string;
  items: string[];
}

function sections(lang: Lang): Section[] {
  const s = stringsFor(lang);
  return lang === 'uk'
    ? [
        { title: s.disclaimerTitle, items: [s.disclaimerUnofficial, s.disclaimerNoLiability] },
        {
          title: 'Сповіщення',
          items: [
            'Сповіщення й нагадування можуть запізнитися або не дійти: їх доставляє служба вашого браузера, а графік ми перевіряємо раз на п’ять хвилин.',
            'Не покладайтеся на них, коли від світла залежить здоров’я чи безпека.',
          ],
        },
        {
          title: 'Користування',
          items: [
            'Сайт безкоштовний і надається «як є», без гарантій, що він працюватиме завжди й без помилок.',
            'Не надсилайте автоматичних запитів частіше, ніж людина: сайт обмежує кількість запитів за хвилину.',
            'Ці умови можуть змінитися; чинна версія завжди на цій сторінці.',
          ],
        },
      ]
    : [
        { title: s.disclaimerTitle, items: [s.disclaimerUnofficial, s.disclaimerNoLiability] },
        {
          title: 'Notifications',
          items: [
            'Notifications and reminders can arrive late or not at all: your browser’s push service delivers them, and we check the schedule every five minutes.',
            'Do not rely on them where health or safety depends on the power.',
          ],
        },
        {
          title: 'Use',
          items: [
            'The site is free and provided “as is”, with no guarantee that it will always work or be free of errors.',
            'Do not send automated requests faster than a person would: the site limits the number of requests per minute.',
            'These terms may change; the current version is always on this page.',
          ],
        },
      ];
}

export function renderTermsPage(s: Strings, back: string): string {
  const body = sections(s.lang)
    .map((sec) => `<div class="group"><h2>${esc(sec.title)}</h2><ul class="plain">${sec.items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul></div>`)
    .join('');
  return `<nav class="top"><a class="link back" href="${esc(back)}">← ${esc(s.back)}</a></nav>` +
    `<section class="settings privacy"><h1>${esc(s.terms)}</h1>${body}` +
    `<p class="muted small center"><a class="link" href="/privacy">${esc(s.privacy)}</a></p>${renderContact(s)}</section>`;
}
