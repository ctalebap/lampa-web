// Makes a VAPID key pair for Web Push (SPEC §7.1):
//   node scripts/vapid.mjs              prints both keys
//   node scripts/vapid.mjs --dev-vars   also writes them to .dev.vars for `wrangler dev` (kept out of git)
// For production: `npx wrangler secret put VAPID_PUBLIC_KEY` and `... VAPID_PRIVATE_KEY` with the printed values.
// Keep the pair: a new public key makes every existing browser subscription useless.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const b64url = (bytes) => Buffer.from(bytes).toString('base64url');

const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const publicKey = b64url(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)));
const privateKey = (await crypto.subtle.exportKey('jwk', pair.privateKey)).d;

console.log(`VAPID_PUBLIC_KEY=${publicKey}`);
console.log(`VAPID_PRIVATE_KEY=${privateKey}`);

if (process.argv.includes('--dev-vars')) {
  const file = new URL('../.dev.vars', import.meta.url);
  const kept = existsSync(file)
    ? readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l && !/^VAPID_(PUBLIC|PRIVATE)_KEY=/.test(l))
    : [];
  writeFileSync(file, [...kept, `VAPID_PUBLIC_KEY=${publicKey}`, `VAPID_PRIVATE_KEY=${privateKey}`, ''].join('\n'));
  console.log('written to .dev.vars');
}
