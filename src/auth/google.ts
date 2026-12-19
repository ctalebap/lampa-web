// Verifies a Google ID token from "Sign in with Google" (SPEC §8): RS256 signature against Google's
// published keys, then `aud`, `iss` and `exp`. Only `sub` is used; e-mail, name and picture are ignored.

import { b64urlDecode } from '../push/webpush';

export const GOOGLE_CERTS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const ISSUERS = ['accounts.google.com', 'https://accounts.google.com'];
/** Clock difference tolerated between Google and the Worker. */
const LEEWAY_S = 60;

export interface GoogleKey {
  kid: string;
  kty: string;
  n: string;
  e: string;
  alg?: string;
}

export type KeySource = () => Promise<GoogleKey[]>;

export class TokenError extends Error {}

const dec = new TextDecoder();

function part(text: string): Record<string, unknown> {
  try {
    return JSON.parse(dec.decode(b64urlDecode(text))) as Record<string, unknown>;
  } catch {
    throw new TokenError('malformed token');
  }
}

/** Returns the Google account id (`sub`) or throws TokenError. */
export async function verifyGoogleIdToken(
  token: string,
  opts: { clientId: string; now: Date; keys: KeySource },
): Promise<{ sub: string }> {
  const pieces = token.split('.');
  if (pieces.length !== 3 || token.length > 4096) throw new TokenError('malformed token');
  const [h, p, sig] = pieces as [string, string, string];
  const header = part(h);
  if (header.alg !== 'RS256' || typeof header.kid !== 'string') throw new TokenError('unexpected algorithm');

  const jwk = (await opts.keys()).find((k) => k.kid === header.kid && k.kty === 'RSA');
  if (!jwk) throw new TokenError('unknown key');
  const key = await crypto.subtle.importKey(
    'jwk',
    { kty: 'RSA', n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify'],
  );
  let signature: Uint8Array;
  try {
    signature = b64urlDecode(sig);
  } catch {
    throw new TokenError('malformed token');
  }
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, signature, new TextEncoder().encode(`${h}.${p}`));
  if (!ok) throw new TokenError('bad signature');

  const claims = part(p);
  const now = Math.floor(opts.now.getTime() / 1000);
  if (claims.aud !== opts.clientId) throw new TokenError('wrong audience');
  if (!ISSUERS.includes(String(claims.iss))) throw new TokenError('wrong issuer');
  if (typeof claims.exp !== 'number' || claims.exp + LEEWAY_S < now) throw new TokenError('expired');
  if (typeof claims.iat === 'number' && claims.iat - LEEWAY_S > now) throw new TokenError('issued in the future');
  if (typeof claims.sub !== 'string' || claims.sub === '' || claims.sub.length > 255) throw new TokenError('no subject');
  return { sub: claims.sub };
}

let cached: { keys: GoogleKey[]; until: number } | null = null;

/** Google's keys, kept for as long as Google's `Cache-Control: max-age` allows (an isolate lives a while). */
export async function googleKeys(fetcher: typeof fetch = fetch, now = Date.now()): Promise<GoogleKey[]> {
  if (cached && cached.until > now) return cached.keys;
  const r = await fetcher(GOOGLE_CERTS_URL);
  if (!r.ok) throw new TokenError(`could not load Google keys: HTTP ${r.status}`);
  const body = (await r.json()) as { keys?: GoogleKey[] };
  const maxAge = Number(/max-age=(\d+)/.exec(r.headers.get('Cache-Control') ?? '')?.[1] ?? 3600);
  cached = { keys: body.keys ?? [], until: now + Math.min(maxAge, 24 * 3600) * 1000 };
  return cached.keys;
}
