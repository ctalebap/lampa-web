#!/usr/bin/env node
'use strict';

// Rebuilds data/addresses.tsv from the energy.uz.gov.ua API (SPEC §4.3), which replaced the
// old page on 2026-12-17. Walks Lviv Oblast city → street → house and asks each house which queues it is in.
// An address in several queues gets a row for each. The site bundles the file (src/addresses/bundled.ts).
// Usage: npm run addresses --  [--delay ms]   (one request at a time; takes a few minutes)

const fs = require('fs');
const path = require('path');

const API = 'https://energy.uz.gov.ua/api/outages';
const REGION_ID = 4; // Lviv Oblast
const USER_AGENT = 'Lampa address list updater';
const projectRoot = path.resolve(__dirname, '..');
const outPath = path.join(projectRoot, 'data', 'addresses.tsv');

const delayArg = process.argv.indexOf('--delay');
const DELAY_MS = delayArg > 0 ? Number(process.argv[delayArg + 1]) : 150;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let requests = 0;
async function get(endpoint, params) {
  const url = `${API}/${endpoint}?${new URLSearchParams({ region_id: String(REGION_ID), ...params })}`;
  for (let attempt = 0; ; attempt++) {
    await sleep(DELAY_MS);
    requests++;
    try {
      const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' } });
      if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (e) {
      if (attempt >= 3) throw new Error(`${endpoint} ${JSON.stringify(params)}: ${e.message}`);
      await sleep(2000 * (attempt + 1));
    }
  }
}

/** "3.1" → "3-1"; null for anything else. */
function subqueue(number) {
  const m = /^(\d)\s*[.-]\s*(\d)$/.exec(String(number ?? '').trim());
  return m && m[1] >= 1 && m[1] <= 6 && m[2] >= 1 && m[2] <= 2 ? `${m[1]}-${m[2]}` : null;
}

const clean = (s) => String(s).replace(/[\t\r\n]+/g, ' ').trim();
const collator = new Intl.Collator('uk', { numeric: true });

async function main() {
  // (sq, city, street) → houses
  const rows = new Map();
  const cities = await get('cities', {});
  let houses = 0;
  for (const [i, city] of cities.entries()) {
    const streets = await get('streets', { city });
    for (const street of streets) {
      for (const house of await get('houses', { city, street })) {
        houses++;
        const r = await get('search', { type: 'all', city, street, house });
        for (const q of r.queues ?? []) {
          const sq = subqueue(q.number);
          if (!sq) continue;
          const key = [sq, clean(city), clean(street)].join('\t');
          if (!rows.has(key)) rows.set(key, []);
          rows.get(key).push(clean(house));
        }
      }
    }
    process.stdout.write(`\r${i + 1}/${cities.length} places, ${houses} houses, ${requests} requests`);
  }
  process.stdout.write('\n');

  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Kyiv' });
  const lines = [...rows]
    .map(([key, list]) => `${key}\t${[...new Set(list)].sort(collator.compare).join(', ')}`)
    .sort(collator.compare);
  // The header is exactly "# uz.gov.ua <date>": both readers parse the date after the prefix.
  fs.writeFileSync(outPath, `# uz.gov.ua ${today}\n${lines.join('\n')}\n`, 'utf8');
  const bySq = {};
  for (const l of lines) bySq[l.slice(0, 3)] = (bySq[l.slice(0, 3)] ?? 0) + 1;
  console.log(`wrote ${lines.length} addresses rows to ${outPath}`);
  console.log(Object.keys(bySq).sort().map((k) => `${k}: ${bySq[k]}`).join('  '));
}

main().catch((err) => {
  console.error(`\nError: ${err.message}`);
  process.exit(1);
});
