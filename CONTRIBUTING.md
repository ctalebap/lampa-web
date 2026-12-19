# Contributing

Thanks for helping. Issues and pull requests are welcome in Ukrainian or English.

## Reporting

- **A wrong or missing address:** use the "Wrong address" issue template. Issues are public, so the settlement and street are enough; no need for your house number.
- **The site shows something different from energy.uz.gov.ua:** say which subqueue, which date, and what each showed, with a screenshot if you can.
- **Security problems:** see [SECURITY.md](SECURITY.md), not a public issue.

## Changing the code

```sh
npm install
npm test
npm run typecheck
```

Both must pass; CI runs them on every pull request.

Ground rules:

- **Source formats only accumulate.** The source changes its format from time to time. When it does, save a real answer to `fixtures/` (named with the date and what is new), add a test that reads it, and teach the parser the new form **without** dropping any earlier one. Never make a pattern stricter. See [docs/RULES.md](docs/RULES.md) §4.2.
- **A failed check never notifies.** A download or parse error keeps the stored schedule and sends nothing, and above all never sends a "cancelled" notification (RULES §4.4).
- **The schedule is read once for everyone,** from the cron handler. Nothing a visitor does may trigger a request to UZ.
- **Privacy:** no new cookies, third-party scripts or stored personal data without updating the privacy page (`src/view/privacy.ts`) in both languages.
- **Texts** live in `src/text.ts` (Ukrainian and English); add both.
- Bump `ASSET_VERSION` in `src/version.ts` when `public/style.css` or the browser code changes.
- Keep [docs/SPEC.md](docs/SPEC.md) in step with behaviour changes.

## Updating the address list

```sh
npm run addresses
```

It walks the energy.uz.gov.ua API one request at a time, which takes a few minutes. Commit the new `data/addresses.tsv` on its own.
