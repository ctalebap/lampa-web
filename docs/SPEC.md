# Lampa Web: specification

Status: v1, live at https://lampa.homes since 2026-12-14.
The schedule rules shared with the original Android app (source format, parsing, which day to show, change detection, reminders, branding) are in [RULES.md](RULES.md); "RULES §x" points there. Bare "§x" points to this file.

Lampa Web is a public site for the same UZ schedule. Anyone opens it, picks an address once, and from then on the first page shows their outage times with no table to decode. Notifications are optional.

## 1. Decisions (owner, 2026-12-09)

| Question | Decision |
|---|---|
| Audience | **Public**, Lviv Oblast addresses from the UZ page |
| Hosting | **Cloudflare** (Workers, D1, Cron Triggers, Queues) |
| Repository | Its own public repository (since 2026-12-19). It began next to the Android app, so some rules are ports of the app's Kotlin code |
| Accounts | **Optional.** Anonymous by default. "Sign in with Google" only remembers the subqueue and settings across devices |

## 2. Scope

In v1:
- First page with the user's current state, today's and tomorrow's timeline.
- Address search, saved on the device (two cookies, §6.4) or, if signed in, on the account.
- Web Push: change notifications and reminders before an outage.
- Optional Google sign-in.
- ICS calendar feed per subqueue.
- Ukrainian (default) and English; light and dark.

Later: Telegram bot, several addresses per user, weekly statistics, publication-time hints.

Out of scope: other regions, other providers, e-mail or SMS, a native home-screen widget.

## 3. Architecture

```
uz.gov.ua ──poll──▶ Worker (cron, every 5 min)
                      │ parse                        → D1: snapshots
                      │ diff vs previous           → Queue: push jobs
Worker (cron, every minute) → reminders due        → Queue: push jobs
Queue consumer → Web Push (VAPID) → browsers
Browser (PWA) ──▶ Worker API + static assets (same origin)
```

- **One Worker project** (this repository) serves static assets and `/api/*`, and has the cron and queue handlers. TypeScript, no front-end framework heavier than Preact.
- **Polling happens once for everyone**, never per visitor. The Worker sends a generic `User-Agent` and uses `If-Modified-Since`/ETag if the server supports them.
- **Time** is fixed to `Europe/Kyiv` for all schedule logic, as in the app.
- **Inputs:** the tests read `fixtures/`; the address index is `data/addresses.tsv`, bundled at build time and rebuilt by `npm run addresses` (`scripts/update-addresses.cjs`).

### 3.1 Why a queue
Cloudflare limits the number of outgoing requests per invocation (50 on the free plan, 1000 on paid). A public site with many subscribers cannot send all pushes from one cron call. The cron handler therefore only decides **who gets what** and enqueues jobs. The queue consumer sends in batches. Plan on the Workers Paid plan (about 5 USD/month) once the subscriber count passes a few dozen.

## 4. Parsing and history (server)

- The old page parser (`src/parser/uzPage.ts`): same selectors, same tolerant date and subqueue forms, same error classes (RULES §4.2–4.4).
- **Formats only accumulate.** Every fixture in `fixtures/` becomes a test case. A new page form adds a new fixture and a test, and never replaces a pattern with a stricter one.
- **A failed fetch or parse changes nothing:** keep the last good data, notify nobody, record the error and show "UZ page unreachable, data from HH:mm" in the UI.
- **Retries and grace (owner, 2026-12-14).** The site checked every 5 minutes from Cloudflare data centres and said "Не вдалося перевірити" after any single failed check, which happened far more often than in the app (every 30 minutes, from the phone's Ukrainian connection); the failures were the UZ site refusing a request now and then (`http`). So: a refused or dropped download is tried again after 3 s and 10 s within the same check (`downloadWithRetry`); a parse error is not retried. The page says "Не вдалося перевірити · дані HH:mm" only when the last attempt failed **and** the last good check is over 30 minutes old (`STALE_AFTER_MS` in `src/schedule/choice.ts`); before that it keeps "Перевірено HH:mm". This differs from the app's `WidgetModel`, which shows any failure. Each check's outcome is counted (§9.1), and the failed attempts are logged to Workers Logs (`[observability.logs]` in `wrangler.toml`, only the Worker's own lines: `invocation_logs = false`, so no visitor requests).
- **History is mandatory.** The page replaces today's date when it switches to tomorrow's, so each successful parse is stored per date and subqueue. Visitors keep seeing today after the page moves on.
- RULES §4.5 applies: a date that loses its hours table keeps its stored intervals and sends no cancellation.

### 4.1 Data (D1)

```
days(date PK, hours_json, published_at, changed_at, seen_at)  -- one row per published date (built, step 1)
day_versions(date, seen_at, hours_json)                       -- every distinct table a date has had (built)
page_state(id=1, fetched_at, checked_at, error_kind, error_message, source_hash, etag, last_modified)  -- (built)
users(id, google_sub UNIQUE, subqueue, address, lang, theme, lead_min, quiet_from, quiet_to, created_at, updated_at)  -- (built, step 5)
push_subs(id, endpoint UNIQUE, p256dh, auth, subqueue, lang, lead_min, quiet_from, quiet_to, user_id NULL, created_at, last_ok)  -- (built, step 4)
sent(sub_id, kind, date, start_min, sent_at)                  -- reminder dedupe, PK (sub_id, kind, date, start_min) (built)
```
Intervals are minutes since midnight (0–1440), normalised as in RULES §4.3.

`push_subs.id` is a random UUID, not a counter: it is also the device's HttpOnly `push` cookie, which lets that device change or delete its own row. Quiet hours are minutes since Kyiv midnight; `from > to` wraps past midnight. `quiet_changes` (migration 0005, also on `users`) is 1 when they hold back schedule changes too. `sent` rows older than two days are pruned by the poll cron.

A date's hours table is stored whole, as `{"1-1":[[480,540]],"3-1":[[540,750]]}` with subqueues in order; `{}` means published with no outages. A table is replaced as a unit, so one row per date (not per subqueue) keeps "changed" a plain string comparison. Nothing is pruned: the history is small and feeds publication-time hints.

uz.gov.ua sends no `ETag` or `Last-Modified` (checked 2026-12-09), so every poll downloads the full page, about 210 KB, about 60 MB a day at 5-minute polling. The poller still sends the validators if the server starts providing them.

### 4.2 Running the poller locally
```
npm install
npm test                      # parser over every fixture + poller merge rules
npm run db:migrate:local
npm run dev                   # then: curl "http://localhost:8787/__scheduled?cron=*/5+*+*+*+*"
npx wrangler d1 execute lampa --local --command "SELECT date, hours_json FROM days"
```
Before the first deploy: `npx wrangler d1 create lampa`, put its id into `wrangler.toml`, then `npx wrangler d1 migrations apply lampa --remote`.

### 4.3 energy.uz.gov.ua API (owner, 2026-12-17)

Since about 11:05 on 2026-12-17 the old page answers 301 to `https://energy.uz.gov.ua/outages`, a script-driven site with no schedule in its HTML. Its public JSON API (no sign-in, no cookies) answers per address:

- `GET /api/outages/regions` → Lviv Oblast is `region_id=4`; then `cities?region_id=`, `streets?region_id=&city=`, `houses?region_id=&city=&street=`.
- `GET /api/outages/search?type=all&region_id=4&city=&street=&house=` → `{"status":"queue_planned","queues":[{"number":"3.1","outage_type":"planned","schedule":{"tuesday":["09:00-12:00","23:00-00:00"],…},"updated_at":…}]}`. One address may belong to several queues. `{"status":"region_emergency"}` means the region is in emergency mode.

How it is read (`src/source/energySource.ts`):
- **Probes:** one address per subqueue (`PROBES`), found by walking the lists. A probe is skipped when an earlier answer already brought its subqueue (11 requests on 2026-12-17). Each request has the usual retries.
- **Dates:** the schedule is keyed by weekday; only yesterday, today and tomorrow are read. A date is published when any queue has its weekday; a queue without it has no outages that day. Yesterday is stored only when present.
- **Safety:** a subqueue missing from every answer, emergency mode, or a malformed answer is a parse error, so the stored schedule stays (§4). A missing subqueue means its probe address moved to another queue: replace the probe.
- `"00:00"` as an end is 24:00. The old page parser stays in the code; `poll` takes either kind of download.
- Fixture: `fixtures/energy_2026-12-17.json` (the answers, keyed by probe subqueue).
- Address list (2026-12-17): `npm run addresses` (`scripts/update-addresses.cjs`) rebuilds `data/addresses.tsv` from the API (city → street → house → queues), one request at a time; an address in several queues gets a row per queue, and the search rows show the subqueue. The old-page list is kept as `fixtures/addresses_2026-12-02.tsv` for the search tests.

## 5. API

All JSON, same origin. Public reads send `Cache-Control: public, max-age=60` (schedule) and `max-age=3600` (addresses); that caches in browsers only, since a Worker response is not cached at the edge without the Cache API.

| Route | Purpose |
|---|---|
| `GET /api/schedule/:sq` | Built (step 2). `{subqueue, days, fetchedAt, checkedAt, error}`. `days` maps each **published** date from yesterday to tomorrow to `[start, end]` minute pairs; `[]` = published, no outages; a missing date = not published. The page decides what to lead with (RULES §5.3) |
| `GET /api/addresses?q=` | Built (step 2). `{total, results}`, at most 10 results of `{subqueue, settlement, street, houses, matched}`; `matched` holds the row's house numbers that matched numbers in the query |
| `POST /choose` | Built (step 2). Form fields `sq` and optional `label`. Saves them in cookies (§6.4) and redirects to `/` (303) |
| `POST /api/push/subscribe` | Built (step 4). Body: the browser's `PushSubscription` JSON. Subqueue, language, lead and quiet hours come from the device's cookies; 409 without a saved subqueue. Requires `Origin` = the site. The endpoint must be `https` on a browser push service (FCM, Mozilla, Apple, Windows) and the keys must have the right lengths. Idempotent per endpoint; with a `push` cookie the device's row is reused, so a renewed endpoint replaces the old one. Sets the `push` cookie |
| `DELETE /api/push/subscribe` | Built (step 4). Deletes the device's row and the `push` cookie |
| `POST /api/auth/google` | Built (step 5). Body `{credential}`: the Google ID token. Requires `Origin` = the site. Verifies it, applies the merge rules (§8), links this device's subscription, sets the session cookie. `{ok, conflict}`; 401 for a bad token |
| `POST /account/logout` | Built (step 5). Form; clears the session (and `merge`) cookie, unlinks this device's subscription, 303 to `/settings` |
| `POST /account/merge` | Built (step 5). Form, `keep=account` or `keep=device`; answers the merge question |
| `POST /account/delete` | Built (step 5). Form; deletes the user row and every linked push subscription, clears `session`, `merge` and `push` |
| `GET /api/me` | Built (step 5). The signed-in account's settings; 401 when signed out. Writes go through the same forms as for anonymous visitors (`/choose`, `/settings`), so there is no `PUT` |
| `GET /ics/:sq.ics` | Built (step 6). Calendar feed (`src/ics.ts`): one event per outage on the published days from a week ago to tomorrow; UTC times, UID `<sq>-<date>-<start>-<end>@<host>`, refresh hint 30 min, `Cache-Control: public, max-age=300`. Calendar apps send no cookies, so `?lang=en` picks English (Ukrainian otherwise) |
| `GET /privacy` | Built (step 6). The privacy page (§9) |

Rate limits (built, step 6): Workers rate-limit bindings in `wrangler.toml`, per IP (`CF-Connecting-IP`), counted per Cloudflare location. `SEARCH_LIMIT`, 60 a minute: `GET /api/addresses` and `GET /address?q=`. `WRITE_LIMIT`, 20 a minute: every `POST` and `DELETE` (forms, subscribe, sign-in). Over the limit: 429 with `Retry-After: 60`, JSON for `/api/…`, a short page otherwise ("Забагато запитів. Спробуйте за хвилину."). Schedule reads and the feed are not counted. Without the bindings nothing is limited. The push endpoint validates that `endpoint` is an `https` URL on a known push service host.

## 6. Pages

### 6.1 First page (`/`)
With a saved address, **no clicks**. Above the card, the address with its subqueue beside it as a small accent-coloured badge ("Львів, Городоцька 286б `3-1`"; screen readers hear "Підчерга 3-1"):
1. **State card:** the day ("Сьогодні · Ср 09.12" / "Завтра · Чт 10.12"), then the headline "Відключення о 16:30" / "Світла немає до 20:00" (amber card) / "Відключень немає" / "На сьогодні більше немає" / "Графік ще не опубліковано", then `16:30–20:00 · 3 год 30 хв · +1`. The day and interval choice follow RULES §5.3. The headline never repeats "Завтра": the day line says it.
2. **Day bar:** 24 hours, outages in terracotta, the current one amber, past ones faded, a "now" marker; the interval list underneath (past ones struck through) and "Разом: …".
3. **Tomorrow:** the same bar, or "Графік ще не опубліковано".
4. **Footer line:** "Перевірено 14:20 ↻" (a refresh button) and the notification button. Beside "Джерело: uz.gov.ua", an (i) button opens the disclaimer: a native popover (`popovertarget`, so it works without the script), placed after `<main id="app">` because the script redraws #app every minute. It says the service is unofficial and not tied to Ukrzaliznytsia, and that we are not responsible for when the power is actually on or off; it links "Умови користування" (`/terms`). The place line above the card has "Поділитися": a link to the subqueue's own page (`/3-1`); the script opens the phone's share sheet (`navigator.share`) or copies the link and shows "Посилання скопійовано". The shared link carries only the subqueue, never the address.

Without a saved address: the search page (`/address`): one search box with results while typing, which also works without a script (the form submits; each result is a small POST form). Below it, "Я знаю свою підчергу" opens the 12-item picker. The subqueue number appears in that badge, in settings, in the shareable URL, and on `/:sq` when no address is saved for it ("Підчерга 4-2").

**Rendering.** `src/view/render.ts` builds the HTML as plain strings. The Worker renders the page for the first paint; the browser script (`src/client/main.ts`, ~12 KB) re-renders it with the same code each minute, re-reads `/api/schedule/:sq` every 5 min, when the tab becomes visible, and on the refresh button. The refresh button only re-reads the stored data; visitors never trigger a poll of uz.gov.ua.

### 6.2 `/:sq` (for example `/3-1`)
Same view, no stored address needed. This is the shareable and bookmarkable link. Visiting it never overwrites the saved address unless the user taps "Зробити моєю".

### 6.4 Where the choice is kept (built, step 2)
First-party cookies, not `localStorage`, so the Worker can render `/` with the schedule, language and theme already in it (`src/prefs.ts`): `sq=3-1`, `addr=<URI-encoded label>`, since step 3 `lang=uk|en` and `theme=light|dark`, and since step 4 `lead=10|15|30|60`, `quiet=1320-420` (or `off`; no cookie means the default 23:00–07:00) and `push=<subscription id>` (HttpOnly). All are `Path=/; Max-Age=400 days; SameSite=Lax`, plus `Secure` on https. Each is validated on read; a bad value falls back to the default (Ukrainian, system theme). Picking a subqueue without an address clears `addr`; choosing the system theme deletes `theme`.

### 6.5 Address list caveat
The UZ list is hand-edited, and one building can appear under several subqueues. Example (list of 2026-12-02): Львів, Городоцька 286б is in 1-2 (`286б`), 3-1 (`226а; 286б; 242; 124`) and 6-2 (`286 Б`). Search shows all three rows and the visitor has to guess. Open: how to help them choose (see §14).

### 6.3 Settings (`/settings`)
Address or subqueue, language, reminder lead time (off, 10, 15, 30, 60 min), quiet hours, notification permission state, Google sign-in or sign-out, delete my data.

Built in step 4: a "Сповіщення" group with the switch ("Увімкнути сповіщення" / "Вимкнути", shown by the script; the status text says on, off, blocked by the browser, unsupported, or the iPhone Home Screen hint), "Нагадування перед відключенням" (Не нагадувати, за 10 / 15 / 30 / 60 хв; default none) and "Тихі години" (two lists of times every half hour, 00:00–23:30 in 24-hour time, not `<input type="time">`, which a browser in English shows with AM/PM; 23:00–07:00 by default; "—" in both turns them off; then a checkbox "Зміни графіка в тихі години теж не надсилати", off by default and disabled without quiet hours, kept in the `quiet` cookie as a `-c` suffix (`1380-420-c`); the script saves only when both are filled or both cleared). These are cookies too, and when the device has a subscription each change is copied to its row, as are a new address (`POST /choose`) and the language. "Забути адресу" also deletes the subscription. The group is left out when the server has no VAPID keys. The first page shows "Сповіщення про зміни" (a link to this group) under the footer while the device has none on. Reminders and quiet hours show only while this device's notifications are on (server-rendered from the `push` cookie, then kept in step by the script), so nothing can be set that would have no effect, and "off" appears in one place only: the switch.

Built in step 6: a "Календар" group (with a saved address): "Додати в Google Календар" opens `https://calendar.google.com/calendar/r?cid=<the webcal link, URI-encoded>` in a new tab, where Google asks to add the feed (desktop web; Google refreshes such calendars only every several hours, so this suits planning, not last-minute changes); "Календар iPhone чи Outlook" opens the `webcal://` link in the device's calendar app; below them the plain `https://` link in a read-only field (selected on tap) for adding by hand. The page ends with a "Приватність" link.

Built in step 3: the saved address with "Змінити" and "Забути адресу" (`POST /forget` clears `sq` and `addr`, keeps language and theme), language (Українська / English, each named in itself), theme (Як у системі / Світла / Темна). The options are one form posting to `POST /settings` (303 back); with the script, picking an option submits it at once and the "Зберегти" button is hidden. Every page has a settings icon at the top right. The rest arrives with push (step 4) and sign-in (step 5).

## 7. Notifications

- **Permission is requested only after a tap** on "Увімкнути сповіщення", never on page load. If the permission is denied, the page says how to re-enable it and keeps working as a plain site.
- **Change notification:** produced when a new snapshot differs from the previous one for a subqueue that has subscribers (`src/schedule/diff.ts`). Choosing a different subqueue is a baseline reset and sends nothing (RULES §5.1).
- **Reminder:** the per-minute cron finds intervals starting in `lead_min` minutes per subscription. `sent` makes it fire once per (subscription, date, start).
- **Quiet hours:** 23:00–07:00 by default; reminders are skipped inside the window. Schedule changes still go out by default; a device that ticked "Зміни графіка в тихі години теж не надсилати" gets none inside its window (owner, 2026-12-14), and they are not sent later: the page shows the current schedule.
- **Dead subscriptions:** a 404 or 410 from the push service deletes the row.
- **Payload** is small: kind, subqueue, date, text already in the subscriber's language. The service worker shows it and opens `/` on tap. Notification icon: the terracotta lamp mark.
- **iOS:** Web Push works only on iOS 16.4+ with the site added to the Home Screen. Show a short "Add to Home Screen" hint on iOS Safari, and offer the ICS feed there as the alternative.

### 7.1 As built (step 4)
- **Change notifications:** after each successful poll that is not the first one ever (`baseline`), `src/schedule/diff.ts` runs for each subqueue that has subscribers; each subscriber gets one job per changed date. Title "Графік на Чт 10.12 змінено", one line per change, tag and `Topic` `change-<date>` (a later change replaces the earlier one), TTL 12 h.
- **Reminders:** a second cron, `* * * * *`, reads today and tomorrow and asks `src/schedule/reminders.ts` which reminders are due: start − lead has passed by less than 10 min and the outage has not started (a late or skipped run still sends). Each is claimed with `INSERT … ON CONFLICT DO NOTHING RETURNING` into `sent`, skipping subscriptions in quiet hours, so it goes out once. Text "О 08:00 відключення до 12:00 (4 год)", urgency high, TTL until the start.
- **Jobs and queue:** a job is `{subId, note}`; the text is written when sending, in the subscriber's language (`src/push/jobs.ts`). Jobs go to the `lampa-push` queue in batches of 100; the consumer takes 40 at a time and sends them (`src/push/deliver.ts`). 2xx marks `last_ok`; 404 and 410 delete the subscription; 429, 5xx and network errors retry after 30 s (3 tries); anything else is dropped and logged. Without the queue binding the cron sends the jobs itself.
- **Protocol** (`src/push/webpush.ts`, WebCrypto only): aes128gcm encryption (RFC 8291; the test reproduces the RFC's example byte for byte) and a VAPID ES256 token (RFC 8292) for the push service's origin, valid 12 h.
- **Service worker:** shows the notification (icon, a white `badge-96.png` silhouette for Android's status bar), opens or focuses the site on tap, and on `pushsubscriptionchange` subscribes again and posts the new subscription.
- **Keys:** `node scripts/vapid.mjs` prints a key pair; `--dev-vars` writes it to `.dev.vars` for `wrangler dev`. For production: `npx wrangler secret put VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY`, and set `VAPID_SUBJECT` in `wrangler.toml` to the site's address (now a placeholder). Keep the pair: a new public key orphans every subscription. Without keys the site runs with notifications hidden.
- **Before the first deploy:** `npx wrangler queues create lampa-push`, then `npx wrangler d1 migrations apply lampa --remote`.
- **Checked locally (2026-12-10):** the reminder cron claimed a due reminder once (a second run sent nothing), the queue delivered it, FCM answered a made-up token with "gone", and the row was deleted. The built-in browser pane blocks notifications, so a real notification on a phone is still to be tried after deployment (§12).

## 8. Google sign-in (optional)

- Google Identity Services button; the page receives an **ID token** and posts it to `/api/auth/google`. The Worker verifies signature, `aud`, `iss` and `exp` against Google's public keys.
- Scopes: `openid` only. **Store the Google `sub` and nothing else**: no e-mail, name or photo.
- Session: a signed, `HttpOnly`, `Secure`, `SameSite=Lax` cookie, 90 days, rolling.
- **Merge on first sign-in:** if the cookies hold an address and the account has none, the local address goes to the account. If both exist, ask which to keep. After sign-in the Worker reads the settings from the account on every request, and the cookies become a cache.
- **Push stays per device.** Signing in does not subscribe other devices. Each device enables its own notifications, and they all follow the account's subqueue. Changing the subqueue on the account updates the `push_subs` rows linked to it.
- Anonymous use stays fully supported; nothing is gated behind sign-in.
- Needs: a Google Cloud OAuth client, a production domain, and a privacy page. With only `openid` the consent screen needs no sensitive-scope verification.
- **Delete my data** removes the user and linked subscriptions.

### 8.1 As built (step 5)
- **Token check** (`src/auth/google.ts`): RS256 against Google's keys (`/oauth2/v3/certs`, kept per isolate for Google's `max-age`, at most a day), `aud` = the client id, `iss` = `accounts.google.com` with or without `https://`, `exp` and `iat` with a minute's leeway. Only `sub` is read.
- **Session** (`src/auth/session.ts`): `session=<user id>.<issued at>.<HMAC-SHA256>` signed with `SESSION_SECRET`, HttpOnly, 90 days, issued again once a day while in use. A bad or expired one, or one for a deleted account, is cleared.
- **Account settings** are the cookie settings: subqueue, address, language, theme, reminder lead, quiet hours (`src/auth/users.ts`). A new account starts with this device's settings.
- **Merge:** an existing account without an address takes this device's. If both have different addresses, the account's applies, a one-day `merge=1` cookie is set, and settings ask "В акаунті збережено адресу «…», а на цьому пристрої вибрано «…». Яку залишити?" with one button per address. Choosing an address on `/address` also answers it. Other settings: the account's win.
- **Every request when signed in:** the Worker reads the account and uses its settings; a page response brings this device's cookies in line (except while the merge question is open), so a page kept for offline use or a sign-out shows the same.
- **Writes** (`/choose`, `/settings`) go to the cookies, the account and every subscription linked to the account. "Забути адресу" clears the address on the account too, and deletes this device's subscription only.
- **Push:** signing in links this device's subscription to the account and brings it to the account's settings; subscribing while signed in links the new one. Signing out unlinks this device's subscription and keeps it. Deleting the account deletes all linked ones.
- **Settings page:** an "Акаунт" group: signed out, a short note on what is kept and Google's button (popup mode, the page language, dark when the page is dark); signed in, "Вийти" and "Видалити акаунт" (the script asks to confirm). Google's script is loaded, and allowed by the CSP (`script-src`, `frame-src`, `connect-src`, `style-src` for `accounts.google.com/gsi/…`, plus `Cross-Origin-Opener-Policy: same-origin-allow-popups`), only on that page and only when signed out.
- **Configuration:** `GOOGLE_CLIENT_ID` in `wrangler.toml` `[vars]` (an OAuth client of type "Web application"; scopes openid/email/profile only, so no verification) and the secret `SESSION_SECRET` (at least 32 characters). Without both, sign-in stays hidden. In the Google Cloud OAuth client, add the site's origin (and `http://localhost:8787` for local testing) under authorised JavaScript origins.
- **Before the first deploy:** `npx wrangler d1 migrations apply lampa --remote` for `0003_users.sql`.
- **Checked:** token checks, sessions, the merge rules, push linking, sign-out and delete through the routes with a test key pair (`test/auth.test.ts`, `test/account.test.ts`). Google's button renders on the settings page under the CSP. A real sign-in is still to be tried with a real client id.

## 9. Privacy and abuse

- No analytics cookies. Third-party scripts: Google's sign-in script, only on the settings page, and Cloudflare's Web Analytics beacon (§9.1).
- A short privacy page lists what is stored: subqueue, language, lead time, push endpoint, Google `sub` if signed in. Built in step 6: `/privacy` (`src/view/privacy.ts`, Ukrainian and English): on the device, on the server, what is not kept, other services (push services, Google's button), how to remove it. Linked from the bottom of settings and from the sign-in note. It links the repository's issues as the contact.
- Terms of use, `/terms` (`src/view/terms.ts`, Ukrainian and English): the disclaimer from the (i) dialog (unofficial; no liability for the actual power), notifications may be late or missing and are not for health or safety, the site is free and "as is", no automated requests. Linked from the (i) dialog and the bottom of settings; the service worker keeps it offline.
- Address text typed into search is not logged; only the chosen subqueue is stored.
- The hand-edited source can be wrong. Each result links "Невірна адреса?", which opens a pre-filled issue or mailto (decided at build time).

### 9.1 Usage statistics (owner, 2026-12-14)
How many people use the site and how many notifications go out, without tracking anyone.
- **Site visits:** Cloudflare Web Analytics, on for the `lampa.homes` zone. Cloudflare adds its beacon script to each page; it reports page views, country, browser and device to `cloudflareinsights.com`, with no cookies and no stored IP. The CSP allows `https://static.cloudflareinsights.com` in `script-src` and `https://cloudflareinsights.com` in `connect-src`. Seen in the Cloudflare dashboard, Web Analytics. It counts visits, not people, and misses visitors who block the script and people who only read notifications.
- **Notifications:** `stats_daily(date, key, count)` (`migrations/0004_stats.sql`, `src/stats.ts`): after each delivery batch the Worker adds one count per note kind and outcome to the Kyiv date's row, e.g. `change.ok`, `reminder.gone`, `change.retry`. A failure to count is logged and never stops a push. Only numbers, nothing per device.
- **Checks of the UZ page:** after each poll the Worker adds `check.ok`, `check.network`, `check.http` or `check.parse`, and `check.retry` for each extra attempt (`checkCounts`).
- **Report:** `npm run stats` (`scripts/stats.mjs`, `--local` for the dev database, `--days N`, default 14) reads D1 through wrangler and prints devices with notifications on (total, reminders on, got a push in 24 h / 7 days, new in 7 days, signed in), Google accounts, devices per subqueue, and per date the delivered changes and reminders, subscriptions found gone, and failed sends; then per date the checks of the UZ page by outcome, retries, and the share that failed.
- The privacy page says both: the daily counters under "on the server", Web Analytics under "other services".

## 10. Front end

- **PWA (built, step 3).** `public/manifest.webmanifest` (standalone, start `/`), PNG icons in `public/icons/` (192 and 512, plain and maskable, plus a 180 px `apple-touch-icon`), drawn from `public/lampa.svg` by `npm run icons` (`scripts/icons.mjs`, uses the `sharp` that wrangler installs; the PNGs are committed).
- **Service worker** `src/sw/sw.ts`, bundled to `public/sw.js` with the client. Script, styles and icons are cached on install in `static-<ASSET_VERSION>`; the old cache is dropped on activate. `/`, `/address`, `/settings`, `/:sq` and `/api/schedule/:sq` go to the network first, and each good answer is kept in `pages-1`; when the network fails the kept copy is shown (any other page falls back to the kept `/`). The page then still re-renders each minute and shows its check time; when the device is offline it adds "Немає з’єднання. Показано збережені дані." Push handling joins it in step 4.
- `ASSET_VERSION` (`src/version.ts`) is the `?v=` on the script and styles and names the static cache: bump it when `public/style.css` or the client changes.
- Palette and mark from RULES §3. Dark mode follows the system unless settings pick light or dark (`<html data-theme>`; the theme-color meta follows).
- Strings live in `src/text.ts` (`UK`, `EN`); shared by the Worker and the browser, which reads the language from the boot JSON. Weekday abbreviations are hard-coded as in RULES §5.4.
- Server-render the first-page state in the Worker for the `/:sq` route so it paints without waiting for a second request.

## 11. Layout in the repo

```
wrangler.toml            Cloudflare config with placeholders (the maintainer deploys wrangler.production.toml)
data/addresses.tsv       the bundled address list
fixtures/                saved UZ pages and API answers, one per observed format
docs/                    this spec, RULES.md, BANNER.md, screenshots
  migrations/            D1 schema
  scripts/icons.mjs      draws public/icons from the mark
  scripts/vapid.mjs      makes the Web Push key pair
  scripts/update-addresses.cjs  rebuilds data/addresses.tsv from the API
  src/
    worker.ts            cron and fetch entry points
    app.ts               routes
    prefs.ts             cookies: subqueue, address, language, theme
    text.ts              UK and EN strings
    version.ts           ASSET_VERSION
    parser/uzPage.ts     the old UZ page parser
    source/, history/    download and the 5-minute poll into D1
    schedule/choice.ts   day-and-interval choice
    addresses/           address search over data/addresses.tsv
    view/render.ts       HTML for every page, shared by Worker and browser
    view/privacy.ts      the privacy page text
    ics.ts               the calendar feed
    client/main.ts       browser script, bundled to public/app.js
    sw/sw.ts             service worker, bundled to public/sw.js
    schedule/diff.ts     change detection
    schedule/reminders.ts  which reminders are due
    push/                Web Push protocol, subscriptions store, jobs, delivery
    auth/                Google ID token check, session cookie, accounts
  public/                styles, mark, manifest, icons/ (app.js and sw.js are built, not committed)
  test/                  vitest; reads fixtures/
```

## 12. Testing

- Parser: one test per fixture, plus the "formats accumulate" cases.
- Diff, day choice, reminder planning: the expected values from RULES §9.
- Cron handlers with a fake clock; queue consumer with a fake push endpoint (including 410 handling).
- Auth: token verification with fixed test keys.
- Manual: Android Chrome push, installed iOS PWA push, Google sign-in on a staging host.

## 13. Delivery order

1. Scaffold, parser port with all fixture tests, D1 schema, 5-minute poller with history.
2. `/api/schedule`, address search, first page and `/:sq`.
3. PWA shell, settings, language, dark mode. (built)
4. Web Push: subscribe, change notifications, reminders, queue fan-out. (built)
5. Google sign-in and merge. (built)
6. ICS feed, privacy page, rate limits, production domain. (built; deployed 2026-12-14 at https://lampa.homes, §14)

## 14. Open points

- **Domain name:** `lampa.homes` (registered at nic.ua; nameservers moved to Cloudflare on 2026-12-14). The zone is on the Cloudflare account (free plan); `routes` in `wrangler.toml` attaches it to the Worker as a custom domain, which makes its DNS record and certificate. `routes` must stay above every `[table]` in that file, or TOML reads it as part of the table and the domain is silently dropped. `VAPID_SUBJECT` is `https://lampa.homes`. Still to do for Google sign-in: add `https://lampa.homes` to the OAuth client's JavaScript origins. The Worker also answers on `lampa-web.lampa-web.workers.dev` (`workers_dev = true`) for testing. The maintainer's `wrangler.production.toml` (domain, D1 id, OAuth client; `npm run deploy:prod`, which, like `npm run stats`, signs in with `wrangler login` and ignores a `CLOUDFLARE_API_TOKEN` set for another account: `scripts/wrangler-prod.mjs`) and production secrets (VAPID pair, `SESSION_SECRET`, in `.prod.vars`) are kept out of git; keep a copy of both somewhere safe.
- **Contact on the privacy page:** the repository's GitHub issues (done 2026-12-19; a footer link on the privacy and terms pages).
- **Google Cloud OAuth client** for sign-in (owner's account; consent screen with only `openid`).
- **"Wrong address" channel:** GitHub issues.
- **Workers Paid plan** from the start, or free until fan-out limits bite. Also check whether Queues are available on the plan chosen; if not, remove the `[[queues.*]]` blocks and the cron sends directly (fine for a few dozen subscribers).
- **Duplicate addresses (§6.5):** show the subqueue on results when the same street and house appear in several rows, or show a note, or leave it.
