import type { GoogleKey } from '../src/auth/google';
import { b64urlEncode } from '../src/push/webpush';

export const CLIENT_ID = '1234-test.apps.googleusercontent.com';
export const NOW = new Date('2026-12-10T12:00:00Z');
const enc = new TextEncoder();

/** A Google-shaped RSA key pair and a way to sign tokens with it. */
export async function testGoogle(kid = 'test-key') {
  const pair = (await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;
  const jwk = (await crypto.subtle.exportKey('jwk', pair.publicKey)) as JsonWebKey;
  const key: GoogleKey = { kid, kty: 'RSA', n: jwk.n!, e: jwk.e!, alg: 'RS256' };
  const sign = async (claims: Record<string, unknown>, header: Record<string, unknown> = { alg: 'RS256', kid, typ: 'JWT' }) => {
    const h = b64urlEncode(enc.encode(JSON.stringify(header)));
    const p = b64urlEncode(enc.encode(JSON.stringify(claims)));
    const sig = new Uint8Array(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, enc.encode(`${h}.${p}`)));
    return `${h}.${p}.${b64urlEncode(sig)}`;
  };
  const claims = (over: Record<string, unknown> = {}) => ({
    iss: 'https://accounts.google.com',
    aud: CLIENT_ID,
    sub: '110169484474386276334',
    email: 'someone@example.com', // present in real tokens, never read
    iat: NOW.getTime() / 1000 - 10,
    exp: NOW.getTime() / 1000 + 3590,
    ...over,
  });
  return { key, sign, claims };
}

