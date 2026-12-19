// The owner's usage report (SPEC §9.1): subscribers, accounts and notifications per day, read from D1.
//   npm run stats             the production database
//   npm run stats -- --local  the local one (`wrangler dev`)
//   npm run stats -- --days 30
// Site visits are in Cloudflare Web Analytics, not here: see the link at the end.

import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const local = process.argv.includes('--local');
const daysArg = process.argv.indexOf('--days');
const days = Math.min(Math.max(Number(process.argv[daysArg + 1]) || 14, 1), 366);

/** The project's wrangler, run with this Node and no shell, so the SQL reaches it as one argument on Windows too. */
const WRANGLER = fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js', import.meta.url));
/** The maintainer's deployment lives in wrangler.production.toml (git ignores it); forks use wrangler.toml. */
const PROD_CONFIG = fileURLToPath(new URL('../wrangler.production.toml', import.meta.url));
const config = !local && existsSync(PROD_CONFIG) ? ['-c', PROD_CONFIG] : [];

/** Runs one SQL statement through wrangler and returns its rows. */
function query(sql) {
  const out = execFileSync(
    process.execPath,
    [WRANGLER, 'd1', 'execute', 'lampa', ...config, local ? '--local' : '--remote', '--json', '--command', sql.replace(/\s+/g, ' ')],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] },
  );
  return JSON.parse(out)[0].results;
}

const iso = (msAgo) => new Date(Date.now() - msAgo).toISOString();
const DAY = 24 * 3600 * 1000;
/** Kyiv date `n` days ago; Intl gives YYYY-MM-DD in the sv-SE locale. */
const kyivDate = (n) => new Date(Date.now() - n * DAY).toLocaleDateString('sv-SE', { timeZone: 'Europe/Kyiv' });

function table(rows, columns) {
  const widths = columns.map((c) => Math.max(c.length, ...rows.map((r) => String(r[c] ?? 0).length)));
  const line = (cells) => cells.map((v, i) => String(v).padStart(widths[i])).join('  ');
  console.log(line(columns));
  for (const r of rows) console.log(line(columns.map((c) => r[c] ?? 0)));
}

const [subs] = query(
  `SELECT COUNT(*) AS total,
     SUM(lead_min > 0) AS reminders_on,
     SUM(last_ok >= '${iso(DAY)}') AS got_push_24h,
     SUM(last_ok >= '${iso(7 * DAY)}') AS got_push_7d,
     SUM(created_at >= '${iso(7 * DAY)}') AS new_7d,
     SUM(user_id IS NOT NULL) AS signed_in
   FROM push_subs`,
);
const [users] = query(`SELECT COUNT(*) AS total, SUM(created_at >= '${iso(7 * DAY)}') AS new_7d FROM users`);
const bySubqueue = query('SELECT subqueue, COUNT(*) AS devices FROM push_subs GROUP BY subqueue ORDER BY subqueue');
const daily = query(`SELECT date, key, count FROM stats_daily WHERE date >= '${kyivDate(days - 1)}' ORDER BY date`);

console.log(`Lampa usage${local ? ' (local database)' : ''}, ${new Date().toLocaleString('uk-UA', { timeZone: 'Europe/Kyiv' })}\n`);
console.log('Devices with notifications on');
table([subs], ['total', 'reminders_on', 'got_push_24h', 'got_push_7d', 'new_7d', 'signed_in']);
console.log('\nGoogle accounts');
table([users], ['total', 'new_7d']);
console.log('\nDevices by subqueue');
table(bySubqueue, ['subqueue', 'devices']);

// One row per date: delivered changes and reminders, subscriptions found gone, and failed sends.
const perDate = new Map();
// And checks of the UZ page: good, failed by kind, and extra attempts after a refused request.
const checks = new Map();
for (const { date, key, count } of daily) {
  const [kind, outcome] = key.split('.');
  if (kind === 'check') {
    const row = checks.get(date) ?? { date, ok: 0, network: 0, http: 0, parse: 0, retry: 0, failed_pct: '' };
    row[outcome] = (row[outcome] ?? 0) + count;
    const all = row.ok + row.network + row.http + row.parse;
    row.failed_pct = all ? `${(((all - row.ok) / all) * 100).toFixed(1)}%` : '';
    checks.set(date, row);
    continue;
  }
  const row = perDate.get(date) ?? { date, changes: 0, reminders: 0, gone: 0, failed: 0 };
  if (outcome === 'ok') row[kind === 'change' ? 'changes' : 'reminders'] += count;
  else if (outcome === 'gone') row.gone += count;
  else row.failed += count; // retry or dropped
  perDate.set(date, row);
}
console.log(`\nNotifications delivered, last ${days} days (Kyiv dates)`);
if (perDate.size === 0) console.log('none yet');
else table([...perDate.values()], ['date', 'changes', 'reminders', 'gone', 'failed']);

console.log(`\nChecks of the UZ page, last ${days} days (every 5 min, so up to 288 a day)`);
if (checks.size === 0) console.log('none counted yet');
else table([...checks.values()], ['date', 'ok', 'network', 'http', 'parse', 'retry', 'failed_pct']);

console.log('\nSite visits: https://dash.cloudflare.com/?to=/:account/web-analytics');
