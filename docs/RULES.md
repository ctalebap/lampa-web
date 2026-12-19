# Lampa: schedule rules

The rules for reading the UZ schedule and turning it into what people see. They were first written for the Lampa Android app, which shows the same schedule in a home-screen widget, and the site follows them. Section numbers are kept from that document, so code comments that say "RULES §4.2" point here; numbers that are missing covered only the Android app. [SPEC.md](SPEC.md) describes the site itself.

Lampa shows planned power outages for one subqueue of Ukrzaliznytsia's (UZ) distribution network in Lviv Oblast. UZ supplies electricity not only to the railway but to homes near it: station settlements, railway houses, whole streets in some towns. Those homes follow UZ's outage schedule, not the regional utility's.

All schedule logic uses the `Europe/Kyiv` time zone.

## 3. Branding

- Name: **Lampa** in both languages.
- Mark: the lamp in `public/lampa.svg`.
- Palette, taken from the mark:
  - cream `#F4E4BC` (surface)
  - dark brown `#513A29` (text and outline)
  - rust `#8F432E` (primary)
  - terracotta `#C86A42` (secondary)
  - amber `#EFB65F` (highlight for "outage now")

## 4. Data source and parsing

Since 2026-12-17 the schedule comes from the JSON API of `energy.uz.gov.ua` (§4.7). Before that it was a hand-edited HTML page on `uz.gov.ua` (§4.1–4.2). The page now redirects to the new site, but its parser stays, with every fixture and test, in case it comes back.

### 4.1 Endpoint (old page)
`GET https://www.uz.gov.ua/about/activity/electropostachannia/electro_consumers/temporary_shutdown/grafikiobmezhen/622320/`
- Response: UTF-8 `text/html`, ~210 KB. No anti-bot challenge was observed.
- Accept a response only when it is HTTP 200, the content type is HTML, and `article.article .body` exists. Anything else is a fetch error.

### 4.2 Page structure (old page)
Order of the children of `article.article > div.body`:
1. A title `p` ("Інформація про графіки погодинних відключень…").
2. A **date** `p`: `<p align="center"><br />&nbsp;30 листопада</p>`.
3. Optionally, the **hours table** `<table border="1">`. It is present only when the schedule is published.
4. A notice `p`.
5. The **address table**, titled "Перелік адрес, що знеструмлюються по чергах та підчергах ГПВ".

**Date.** Use the first `p` whose text, after collapsing `&nbsp;`/whitespace and lower-casing, matches
`^(\d{1,2})\s*(січня|…|грудня)(?:\s*(\d{4})\s*(?:р\.?|року)?)?\s*[.,:;!]*$`.

**Hand-edited page: formats only accumulate.** People edit this page by hand, and its spelling drifts. When a new form appears, the parser learns it **and keeps accepting every earlier form**. Each observed form gets a real-page fixture and a test, so a later change cannot drop it.

Observed forms:
- `<p align="center"><br />&nbsp;30 листопада</p>`
- `<p align="center">01 ГРУДНЯ</p>`: upper case, a leading zero, and no `<br />`/`&nbsp;`.
- `<p align="center">04ГРУДНЯ</p>` (2026-12-04): no space between day and month (`uz_622320_2026-12-04_joined_date.html`). Its hours cells hold each time and each subqueue group in its own `<p>`, which reads the same.

Also tolerated, though not yet seen: a written year (`04 грудня 2026`, `2026 р.`, `2026 року`) and trailing punctuation.

The year is the one that puts the date nearest to today (Kyiv time), which handles the Dec→Jan rollover. A written year is taken as is.

**Hours table.** It is transposed: two rows, one column per time slot:
```html
<tr><td><p>Години відключення</p></td>
    <td><p>00-00</p><p>08-00</p></td> <td><p>08-00</p><p>11-30</p></td> <td><p>11-30</p><p>16-00</p></td>
    <td><p>15-30</p><p>19-00</p></td> <td><p>19-00</p><p>21-00</p></td></tr>
<tr><td><p>№ черги ГПВ (підчерги)</p></td>
    <td><p>Без ГПВ</p></td> <td><p>5(1,2)</p><p>6(1)</p></td> <td><p>Без ГПВ</p></td>
    <td><p>4(1,2)</p><p>3(2)</p></td> <td><p>6(1,2)</p><p>5(2)</p></td></tr>
```
- **Finding the table:** the first `table` after the date `p` whose first-column cell contains `Години відключення`; its second row's first cell contains `черги`. Rows are chosen by their label, not by position.
- **Time cell:** all tokens `(\d{1,2})\s*[-:.]\s*(\d{2})`; exactly 2 (start, end). `00-00` as a start is 00:00; `24-00` or `00-00` as an end is 1440. Any other count is a parse error.
- **Subqueue cell:** tokens split by `<p>`, newlines, `;` or whitespace.
  - `Без ГПВ` (any case and spacing): no outages in this slot.
  - `N(a,b,…)`: queue N, subqueues a, b, … (`5(1,2)` gives 5-1 and 5-2).
  - A bare `N` means both N-1 and N-2. This is an assumption, so it is logged.
  - N is 1–6 and the subqueue 1–2. Anything else is a parse error. Never guess.
  - An **empty** cell means no outages in that slot, with a log note (seen 2026-12-02, `uz_622320_2026-12-02_empty_cell.html`). If **every** slot cell is empty, the page is probably half-edited: a parse error.
- **Incomplete time cell:** a slot without exactly 2 times whose subqueue cell means no outages is skipped with a note (seen 2026-12-11, `uz_622320_2026-12-11_single_time.html`). A slot that has subqueues still needs a full start and end.
- **Column count:** both rows must have the same number of slot columns.
- **Overlaps are normal:** per subqueue, overlapping or touching slots merge (§4.3).
- Hours not covered by any slot have no outages.

Derived from the 17:00 sample (`uz_622320_2026-11-30_hours.html`):

| Subqueue | Intervals |
|---|---|
| 3-1 | none ("Відключень немає") |
| 3-2, 4-1, 4-2 | 15:30–19:00 |
| 5-1 | 08:00–11:30 |
| 5-2, 6-1 | 08:00–11:30, 19:00–21:00 |
| 6-2 | 19:00–21:00 |
| 1-x, 2-x | none |

Derived from the 2026-12-01 sample (`uz_622320_2026-12-01_hours.html`, published 2026-11-30 about 21:50); 1-1 and 1-2 appear in two **adjacent** slots, which merge:

| Subqueue | Intervals |
|---|---|
| 3-1, 3-2, 2-2 | 09:00–12:30 |
| 1-1 | 08:00–09:00, 16:00–21:00 |
| 1-2 | 16:00–21:00 |
| 2-1 | 19:30–21:00 |
| 4-1 | none |
| 4-2, 5-1, 5-2 | 12:30–16:00 |
| 6-1 | 08:00–09:00 |
| 6-2 | 08:00–09:00, 16:00–19:30 |

**Publication timing.** On 2026-11-30 the page showed `30 листопада` with no hours table in the morning, its hours table from about 17:00, and switched to `01 ГРУДНЯ` with its own table at about 21:50. The page **replaces** the date rather than adding one, so today's schedule survives only in stored history. Recording each successful parse per date is mandatory.

**Multiple dates.** Each date `p` owns the hours table that follows it, up to the next date `p` (seen 2026-12-09, `uz_622320_2026-12-09_two_dates.html`).

**Address table.** Not needed for the schedule. Its headings (`^(\d)\s*черга\s+(І|ІІ|I|II)\s+п[іi][дв]черга`, tolerating `1черга`, `підчерга`/`півчерга`, Cyrillic or Latin `I`) list the 12 subqueues 1-1 … 6-2. Address cells are **never** scanned for times: house numbers such as `21 13` or `4; 7; 8` would match.

### 4.3 Model
- A subqueue is `N-M` (displayed `3-1`); the API writes it `3.1`.
- Intervals are minutes since midnight, 0–1440, so `24:00` is representable and shown as `24:00`.
- Intervals are normalised: sorted by start, overlapping or touching ones merged, zero-length ones dropped.
- A date that is not published (no hours table, or not listed at all) shows "Графік ще не опубліковано".
- A published date where the subqueue has no interval shows "Відключень немає".

### 4.4 Failed checks
A failed download or a parse error keeps the stored schedule, notifies nobody, and records the error. It never produces a "cancelled" notification.

### 4.5 A published date loses its hours
If a later check shows the same date without its hours, that is inconclusive: keep the stored intervals, send **no** cancellation, keep the reminders, and log it. Only an explicit table, even one that is all `Без ГПВ`, can remove intervals.

### 4.7 energy.uz.gov.ua API
Read per address, one probe address per subqueue. The details are in [SPEC.md](SPEC.md) §4.3.

## 5. Behaviour

### 5.1 Changing the subqueue
Choosing another subqueue re-renders and resets the baseline. It never produces change notifications.

### 5.3 Which day and interval to show
Let `now` be the current Kyiv time and `today` the Kyiv date.

**Day choice.** Show `today`, unless today has nothing left: it is published with no interval ending after `now`, or it is not published. In that case, show `tomorrow` if it is published. Otherwise, stay on today.

**Interval choice** (within the chosen day):
1. If `now` is inside an interval, show that interval (**current**).
2. Otherwise, show the first interval with `start > now` (**next**). For tomorrow, that is its first interval.
3. `+N` is the number of intervals that day that start after the shown one. Leave it out when `N == 0`.

Examples:
- Today has nothing left, tomorrow is published with no intervals: `Вт 01.12` / "Відключень немає".
- Today has nothing left, tomorrow is not published: `Пн 30.11` / "На сьогодні більше немає".

### 5.4 Texts
- Weekday abbreviations, hard-coded because the platform's short forms differ: uk `Пн Вт Ср Чт Пт Сб Нд`, en `Mo Tu We Th Fr Sa Su`. Dates as `dd.MM`.
- Duration is the whole interval length, never a countdown: uk `4 год`, `1 год 30 хв`, `30 хв`; en `4 h`, `1 h 30 min`, `30 min`.
- Separator ` · `; an en dash `–` between times: `08:00–12:00 · 4 год · +2`.

| State | uk | en |
|---|---|---|
| Interval to show | `08:00–12:00 · 4 год · +2` | `08:00–12:00 · 4 h · +2` |
| Published, no intervals | Відключень немає | No outages |
| Published, all intervals ended | На сьогодні більше немає | No more today |
| Date not published | Графік ще не опубліковано | Schedule not published yet |
| No data ever, last attempt failed | Не вдалося перевірити | Couldn't check |
| First check still running | Перевіряю… | Checking… |

### 5.7 Change detection and notifications
- Runs only after a **successful** check. A failed one never notifies.
- Old and new intervals are compared **per date** for the subqueue, on dates present in both, plus newly published dates. A date that drops off (yesterday rolling away) is not a cancellation.
- Pairing: an old and a new interval that overlap form a pair; different bounds make it **changed**. An unpaired new interval is **added**, an unpaired old one **cancelled**. When one overlaps several, it pairs with the largest overlap.
- Dates before today and intervals that ended before `now` are ignored. A changed pair is reported unless *both* its intervals have ended, so a running outage that is shortened or extended is still reported.
- The very first successful check is a silent baseline.
- Lines are ordered by start; at equal starts, "changed" comes before "cancelled" and "added".
- A newly published date reports each interval as **added**, and nothing if it has none.
- One notification per date, one line per change; a later change to the same date replaces it.

| Kind | uk | en |
|---|---|---|
| Title | Графік на Пн 30.11 змінено | Schedule for Mo 30.11 changed |
| Added | Додано: 14:00–16:00 | Added: 14:00–16:00 |
| Cancelled | Скасовано: 08:00–12:00 | Cancelled: 08:00–12:00 |
| Changed | Змінено: 08:00–12:00 → 09:00–13:00 | Changed: 08:00–12:00 → 09:00–13:00 |

### 5.8 Reminders
- Off by default. When on, one reminder per future interval of the subqueue, at `start − lead`, skipped if that moment has passed.
- Reminders are keyed by `(date, start)`: a moved start drops the old reminder and adds a new one; a cancelled interval drops its reminder.
- A reminder is shown once, and never after the outage has started.
- Text, uk: `О 08:00 відключення до 12:00 (4 год)`; en: `Outage at 08:00 until 12:00 (4 h)`. Title: `Lampa`.

## 6. Settings

### 6.1 Find the subqueue by address
- **Data.** `data/addresses.tsv`: a `# uz.gov.ua <date>` line, then `subqueue⇥settlement⇥street⇥houses` rows. Text is kept as published ("м. Львів" and "Львів" are both present). It is rebuilt from the API by `npm run addresses` and bundled; visitors never trigger a download.
- **Search.** Every word of the query must start a word of the settlement or street. Case, apostrophes (`'’ʼ`), punctuation, a Latin `i`, and prefixes such as м., с., смт, вул., пров., просп. are ignored. A number narrows the rows to those listing that house: "12" matches 12, 12а and 12/1 but not 122.
- No match: "Адресу не знайдено…", saying the UZ schedule probably does not apply to an address that is not listed.

## 9. Testing
- **Old page parser:** one test per fixture. The morning fixture is not published; the hours fixtures must give the tables in §4.2.
- **Rollover sequence:** the three 2026-11-30/12-01 fixtures in order (morning, 17:00, 21:50): no notification for 3-1 on the 30th, one "added 09:00–12:30" for the 1st, the 30th survives the switch, and at 21:51 the page leads with `Вт 01.12` / `09:00–12:30 · 3 год 30 хв`.
- **Synthetic variants:** `24-00` as an end, `08:00` with a colon, a bare `5`, all `Без ГПВ`, mismatched column counts (parse error), a `7(1)` token (parse error), an hours table that disappears (§4.5). Every new real variant gets a fixture.
- **Date inference:** `30 листопада` on 2026-11-30 gives 2026-11-30; `01 ГРУДНЯ` on 2026-11-30 gives 2026-12-01; `1 січня` on 2026-12-31 gives 2027-01-01; `04грудня` on 2026-11-30 gives 2026-12-04.
- **Day choice (§5.3):** current, next, `+N`, one interval (no `+0`), all past, no intervals, not published, error with stored data, error without. Both languages.
- **Durations:** 30 min, 1 h, 1 h 30 min, intervals ending at 24:00.
- **Diff (§5.7):** add, cancel, shift, split (1→2), merge (2→1), errors give no notification, a date rolling off gives none, a subqueue change gives none, first publication.
- **Reminders:** move, cancel, lead change, turning off, a past start skipped.

## 11. Acceptance examples
- With the 17:00 fixture, subqueue 3-1 shows "Відключень немає"; 5-2 at 10:00 shows `08:00–11:30 · 3 год 30 хв · +1`.
- After a failed check, stored data stays visible with the time of the last good check.
- Changes to the subqueue's intervals give one notification per date naming the changed hours. Failed checks never give a "cancelled" notification.
- In English: `Mo 30.11`, `4 h`.
