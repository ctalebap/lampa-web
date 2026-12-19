// The sign-in session (SPEC §8): an HttpOnly cookie `session=<user id>.<issued at>.<HMAC>`, valid 90 days
// and renewed once a day while in use. Signed with SESSION_SECRET; nothing else is stored for it.

import { b64urlDecode, b64urlEncode } from '../push/webpush';

export const SESSION_DAYS = 90;
const RENEW_AFTER_S = 24 * 3600;

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

export async function signSession(userId: string, now: Date, secret: string): Promise<string> {
  const body = `${userId}.${Math.floor(now.getTime() / 1000)}`;
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(secret), new TextEncoder().encode(body)));
  return `${body}.${b64urlEncode(sig)}`;
}

/** The user id, and whether the cookie should be issued again; null for a missing, forged or expired one. */
export async function readSession(
  value: string | null | undefined,
  now: Date,
  secret: string,
): Promise<{ userId: string; renew: boolean } | null> {
  const m = /^([0-9a-f-]{36})\.(\d{1,12})\.([A-Za-z0-9_-]{43})$/.exec(value ?? '');
  if (!m) return null;
  const [, userId, issued, sig] = m as unknown as [string, string, string, string];
  const ok = await crypto.subtle.verify('HMAC', await hmacKey(secret), b64urlDecode(sig), new TextEncoder().encode(`${userId}.${issued}`));
  if (!ok) return null;
  const age = Math.floor(now.getTime() / 1000) - Number(issued);
  if (age < -60 || age > SESSION_DAYS * 24 * 3600) return null;
  return { userId, renew: age > RENEW_AFTER_S };
}
