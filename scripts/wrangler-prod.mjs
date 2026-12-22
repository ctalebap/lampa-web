// Runs wrangler against the maintainer's deployment (wrangler.production.toml, which git ignores), signed in
// with `wrangler login`. A CLOUDFLARE_API_TOKEN set elsewhere on the machine (for another project or account)
// would otherwise take precedence and fail with "not authorized" (code 7403), so the Cloudflare credential
// variables are left out of wrangler's environment.
//   node scripts/wrangler-prod.mjs deploy          (npm run deploy:prod)
// Also used by scripts/stats.mjs.

import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

/** The project's wrangler, run with this Node and no shell, so arguments reach it unchanged on Windows too. */
export const WRANGLER = fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js', import.meta.url));
export const PROD_CONFIG = fileURLToPath(new URL('../wrangler.production.toml', import.meta.url));

const CREDENTIAL_VARS = ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_API_KEY', 'CLOUDFLARE_EMAIL', 'CLOUDFLARE_ACCOUNT_ID'];

/** This process's environment without Cloudflare credentials, so wrangler uses its own login. */
export function loginEnv() {
  const env = { ...process.env };
  for (const name of CREDENTIAL_VARS) delete env[name];
  return env;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [command, ...rest] = process.argv.slice(2);
  if (!command) {
    console.error('Usage: node scripts/wrangler-prod.mjs <wrangler command> [args]');
    process.exit(2);
  }
  try {
    execFileSync(process.execPath, [WRANGLER, command, '-c', PROD_CONFIG, ...rest], { stdio: 'inherit', env: loginEnv() });
  } catch (e) {
    process.exit(typeof e.status === 'number' ? e.status : 1);
  }
}
