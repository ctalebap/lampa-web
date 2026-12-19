# Lampa

**Planned power outage schedule for Ukrzaliznytsia's electricity customers in Lviv Oblast, Ukraine.**
Pick your address once; from then on the site shows whether the power is on now, when the next outage is, and the schedule for today and tomorrow.

**→ [lampa.homes](https://lampa.homes)** (Ukrainian and English)

[Українською](README.md)

<p>
  <img src="docs/screenshots/today-light.jpg" alt="First page: the state now and today's schedule" width="270">
  <img src="docs/screenshots/today-dark.jpg" alt="The same in the dark theme" width="270">
  <img src="docs/screenshots/address.jpg" alt="Address search" width="270">
</p>

## Who it is for

Ukrzaliznytsia (UZ), the Ukrainian railway, supplies electricity not only to the railway but to homes near it: station settlements, railway houses, whole streets in some towns and villages. Those homes follow **UZ's outage schedule**, not the regional utility's. Lampa shows that schedule for all of Lviv Oblast.

## Features

- **The state now:** "No power until 20:00" or "Outage at 16:30", with no table or queue numbers to decode.
- **Today and tomorrow:** a 24-hour bar and the list of intervals.
- **Address search:** settlement, street, house number; or pick the subqueue directly.
- **Notifications** (Web Push): schedule changes, and reminders 10–60 minutes before an outage, with quiet hours.
- **Calendar feed** (ICS) for Google Calendar, iPhone or Outlook.
- **Installable** (PWA); offline it shows the last saved data.
- Ukrainian and English, light and dark.
- No ads, no account needed. Google sign-in is optional and only syncs settings across devices; only Google's account id is stored.

## How it works

```
energy.uz.gov.ua ──every 5 min──▶ Cloudflare Worker (cron)
                                    │ parse → D1: schedule history
                                    │ diff vs previous → push queue
Worker (cron, every minute) → reminders due → queue → Web Push → browsers
Browser (PWA) ──▶ pages and API of the same Worker
```

- The schedule is read **once for everyone**, never per visitor.
- A failed check changes nothing: the last good data stays, with the time it was read.
- History is kept, since the source only shows yesterday, today and tomorrow.

TypeScript on Cloudflare Workers, D1 (SQLite), Queues and Cron Triggers. No front-end framework: the Worker renders HTML strings, and a ~12 KB script re-renders the same views in the browser. Web Push encryption and VAPID are implemented with WebCrypto, with no dependencies.

Details: [docs/SPEC.md](docs/SPEC.md) (the site) and [docs/RULES.md](docs/RULES.md) (how the schedule is parsed and shown).

## Development

Node.js 22 or newer.

```sh
npm install
npm test                 # vitest: every saved source format, day choice, diffs, reminders, routes
npm run typecheck
cp .dev.vars.example .dev.vars
npm run vapid -- --dev-vars   # Web Push keys for local use (optional)
npm run db:migrate:local
npm run dev              # http://localhost:8787
```

Run the first check locally: `curl "http://localhost:8787/__scheduled?cron=*/5+*+*+*+*"`.

`npm run addresses` rebuilds the address list (`data/addresses.tsv`) by walking the API settlement → street → house, one request at a time; it takes a few minutes.

See [CONTRIBUTING.md](CONTRIBUTING.md).

## Run your own copy

Everything runs on Cloudflare Workers, D1 and Queues. The free plan is enough for a few dozen notification subscribers; past that you need Workers Paid ([SPEC §3.1](docs/SPEC.md#31-why-a-queue)).

```sh
npx wrangler login
npx wrangler d1 create lampa          # put its database_id into wrangler.toml
npx wrangler d1 migrations apply lampa --remote
npx wrangler queues create lampa-push
npm run vapid                         # then: npx wrangler secret put VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY
npm run deploy
```

In `wrangler.toml`, set `VAPID_SUBJECT` (your site's address), optionally your own domain (`routes`), and `GOOGLE_CLIENT_ID` plus the secret `SESSION_SECRET` for Google sign-in. Without VAPID keys the site runs without notifications; without `GOOGLE_CLIENT_ID` sign-in is hidden.

## Disclaimer

Lampa is unofficial and not affiliated with Ukrzaliznytsia. The schedule comes from [energy.uz.gov.ua](https://energy.uz.gov.ua/outages), which is the authoritative source. We are not responsible for when the power is actually on or off, and notifications may be late or missing.

## License

The code is under the [MIT License](LICENSE).

The name "Lampa", the lamp mark (`public/lampa.svg` and the icons) and the banner are not covered by it. If you run your own copy, give it another name and mark so it isn't mistaken for lampa.homes.

The saved pages and API answers in `fixtures/` and the address list in `data/` are public data from uz.gov.ua and energy.uz.gov.ua, kept here for tests and search.
