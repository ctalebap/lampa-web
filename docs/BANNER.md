# Банер Lampa Web — вимоги до зображення

Статус: зроблено · 2026-12-15. Стосується сайту lampa.homes, див. [SPEC.md](SPEC.md).

## 1. Навіщо

Зображення вгорі сторінки, над станом «зараз світло / зараз відключення».
Два стани:

- **Згорнутий** (звичайний вигляд): вузька смуга 4:1, графік одразу видно.
- **Розгорнутий** (користувач потягнув сторінку вниз, як для оновлення): усе зображення 4:3.

Реалізацію описано в §10.

## 2. Розміри

Ширина вмісту сайту — до 544 CSS px (`max-width: 34rem` у `public/style.css`).
На телефоні це вся ширина екрана, 360–430 CSS px.

| Файл | Розмір | Формат | Вага |
|---|---|---|---|
| Основний | **1290 × 968 px** (4:3) | WebP або AVIF + JPEG як запасний | ≤ 150 КБ |
| Зменшений (для `srcset`) | 645 × 484 px | WebP + JPEG | ≤ 60 КБ |
| Оригінал від генератора | будь-який ≥ 1290 × 968, 4:3 | PNG | — |

Чому 1290: найширший телефон має 430 CSS px × щільність 3 = 1290 реальних пікселів.
Колонка на комп'ютері (544 px × 2 = 1088) теж вкладається.

Колір: sRGB, без прозорості.

## 3. Безпечна зона

```
┌──────────────────────────────┐  ← 1290 px
│   фон: видно лише розгорнутим│  y 0–322
├──────────────────────────────┤
│ ███ БЕЗПЕЧНА ЗОНА 4:1 ███    │  y 323–645 (1290 × 323)
├──────────────────────────────┤
│   фон: видно лише розгорнутим│  y 646–968
└──────────────────────────────┘
```

- Усе важливе (головний предмет, лампа, лінія горизонту) — у середній смузі 1290 × 323.
- Верхня і нижня третини — спокійний фон, що продовжує сцену. Без важливих деталей.
- Ліві й праві краї (по ~5 %) теж без важливого: на деяких екранах вони обрізаються.
- Якщо фокус ліпше зсунути вгору чи вниз, вкажіть нову межу смуги. Сайт покаже ту частину через `object-position`.

## 4. Як показуватиметься

| | Телефон (390 px) | Комп'ютер (колонка 544 px) |
|---|---|---|
| Згорнутий, 4:1 | 390 × ~98 | 544 × 136 |
| Розгорнутий, 4:3 | 390 × ~293 | 544 × 408 |

На комп'ютері — по ширині колонки, із заокругленими кутами (як картки на сторінці).
Банер на всю ширину вікна потребуватиме окремого макета (~2560 px, інша пропорція).

## 5. Вимоги до змісту

- **Без тексту, літер і цифр** на зображенні. Сайт двомовний (uk/en), підписи додаються в HTML.
- **Без логотипів і символіки** сторонніх організацій (зокрема Укрзалізниці), без реальних людей.
- Працює і на світлому фоні сторінки (`#FBF4E4`), і на темному (`#1E1712`). Якщо ні — потрібен другий, темний варіант того самого розміру.
- Без дрібних деталей, які зникнуть на 98 px висоти.
- Обов'язковий `alt`-текст, наприклад: «Тепле світло лампи у вікні вечірнього міста».

## 6. Палітра (з [RULES.md](RULES.md) §3)

| Назва | Колір | Роль |
|---|---|---|
| cream | `#F4E4BC` | світлі площини, небо |
| dark brown | `#513A29` | тіні, контури |
| rust | `#8F432E` | основний акцент |
| terracotta | `#C86A42` | другорядний акцент |
| amber | `#EFB65F` | світло лампи, «зараз» |

## 7. Про програму (для того, хто генеруватиме зображення)

**Lampa** — безкоштовний сайт і Android-застосунок для мешканців Львівщини.
Він показує графік планових відключень електроенергії для обраної адреси.
Дані беруться зі сторінки, яку публікує постачальник.
Людина один раз обирає адресу і далі одразу бачить:

- чи є зараз світло;
- коли наступне відключення і коли воно закінчиться;
- графік на сьогодні й завтра у вигляді смужки годин.

Сайт може надіслати сповіщення, коли графік змінився, і нагадати перед відключенням.
Є «тихі години», коли сповіщення не турбують.

Характер: спокійний, теплий, домашній, людяний. Не тривожний і не технічний.
Ідея назви: лампа як символ світла вдома, яке повертається.
Мова інтерфейсу — українська (основна) та англійська.

## 8. Завдання для генератора зображень

Нижче — готовий текст завдання. Англійською, бо більшість генераторів розуміє її найкраще.

> **Task:** Create a wide header banner illustration for "Lampa", a calm, friendly web app that shows planned power-outage schedules for households in Lviv Oblast, Ukraine. People open it to see whether the electricity is on and when the next outage is.
>
> **Size and shape:** 1290 × 968 px (4:3), landscape. No transparency.
>
> **Composition:** the banner is usually shown cropped to the middle horizontal strip only (1290 × 323 px, y = 323–645). Put the main subject and the most recognisable shapes fully inside that strip. The top and bottom thirds are quiet, continuous background (sky, wall, rooftops, ground) that is revealed only when the user pulls the page down. Keep ~5 % margins on the left and right free of important details. The image must still read clearly when the strip is shown just ~100 px tall on a phone, so use large simple shapes, no fine detail.
>
> **Subject (suggestion):** a warm glowing table lamp or window light in an evening Lviv-style townscape (tiled roofs, old-town silhouettes), the lamp light as the focal point: a feeling of home, warmth and light that comes back. Alternatives in the same spirit are welcome.
>
> **Style:** flat or softly textured vector illustration, calm and cosy, slightly retro, not photorealistic. Not alarming: no darkness-and-danger mood, no lightning, no broken wires, no candles-in-crisis imagery.
>
> **Palette:** cream #F4E4BC, dark brown #513A29, rust #8F432E, terracotta #C86A42, amber #EFB65F for the light. Warm and muted. It must look good next to both a light cream page (#FBF4E4) and a dark brown page (#1E1712).
>
> **Do not include:** any text, letters, numbers or signs; logos or emblems (including railway or energy-company logos); real people or recognisable faces; watermarks; frames or borders.
>
> **Deliver:** one PNG at 1290 × 968 px or larger in exactly 4:3. If possible also a darker evening variant of the same scene for dark mode.

## 9. Приймання

- [ ] 4:3, не менше ніж 1290 × 968.
- [ ] Головне ціле в смузі y 323–645; при обрізанні до 4:1 зображення зрозуміле.
- [ ] Читається на 390 × 98 px (зменшити й подивитися).
- [ ] Немає тексту, логотипів, людей.
- [ ] Добре виглядає на `#FBF4E4` і на `#1E1712`.
- [ ] WebP ≤ 150 КБ (1290) і ≤ 60 КБ (645) після стиснення.

## 10. Реалізація (2026-12-15)

- Зображення від генератора: 1448 × 1086 (4:3). `node scripts/banner.mjs <png>` робить `public/banner-1290.webp` (49 КБ) і `banner-645.webp` (17 КБ).
- Розмітка — `renderBanner()` у `src/view/render.ts`, лише на сторінці графіка, перед `<main id="app">` (сам `#app` перемальовується щохвилини). `alt=""`: зображення декоративне.
- Смуга 4:1, `object-position: 50% 40%`: обличчя й лампа в смузі, зошит видно лише в розгорнутому стані.
- Телефон: на всю ширину. Від 36rem: колонка 34rem із заокругленими кутами.
- `pullToRefresh()` у `src/client/main.ts`: коли сторінка вгорі, потягування вниз розтягує банер за пальцем до 4:3. Якщо відпустити після половини шляху, банер розгортається, перечитує `/api/schedule/:sq` (не перезавантажує сторінку) і щонайменше 0,8 с потому згортається. Дотик або клік робить те саме.
- `overscroll-behavior-y: contain` вимикає браузерне «потягни, щоб перезавантажити» на цій сторінці.
- Обидва WebP кешує service worker (працюють офлайн).
