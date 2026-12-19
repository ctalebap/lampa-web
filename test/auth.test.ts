// Google ID token verification and the session cookie (SPEC §8), with test keys.

import { beforeAll, describe, expect, it } from 'vitest';
import { googleKeys, verifyGoogleIdToken } from '../src/auth/google';
import { readSession, signSession } from '../src/auth/session';
import { b64urlEncode } from '../src/push/webpush';
import { CLIENT_ID, NOW, testGoogle } from './testGoogle';

const enc = new TextEncoder();

let g: Awaited<ReturnType<typeof testGoogle>>;
beforeAll(async () => {
  g = await testGoogle();
});

const verify = (token: string, now = NOW) => verifyGoogleIdToken(token, { clientId: CLIENT_ID, now, keys: async () => [g.key] });

describe('verifyGoogleIdToken', () => {
  it('returns only the account id of a good token', async () => {
    expect(await verify(await g.sign(g.claims()))).toEqual({ sub: '110169484474386276334' });
    expect(await verify(await g.sign(g.claims({ iss: 'accounts.google.com' })))).toEqual({ sub: '110169484474386276334' });
  });

  it('refuses another app, another issuer, an expired token and a forged one', async () => {
    await expect(verify(await g.sign(g.claims({ aud: 'other.apps.googleusercontent.com' })))).rejects.toThrow('wrong audience');
    await expect(verify(await g.sign(g.claims({ iss: 'https://evil.example' })))).rejects.toThrow('wrong issuer');
    await expect(verify(await g.sign(g.claims()), new Date(NOW.getTime() + 2 * 3600_000))).rejects.toThrow('expired');
    const other = await testGoogle();
    await expect(verify(await other.sign(other.claims()))).rejects.toThrow('bad signature');
    const [h, , s] = (await g.sign(g.claims())).split('.');
    const tampered = `${h}.${b64urlEncode(enc.encode(JSON.stringify(g.claims({ sub: 'someone-else' }))))}.${s}`;
    await expect(verify(tampered)).rejects.toThrow('bad signature');
  });

  it('refuses unknown keys, other algorithms and junk', async () => {
    await expect(verify(await g.sign(g.claims(), { alg: 'RS256', kid: 'rotated-away' }))).rejects.toThrow('unknown key');
    await expect(verify(await g.sign(g.claims(), { alg: 'none', kid: 'test-key' }))).rejects.toThrow('unexpected algorithm');
    await expect(verify('not.a.token')).rejects.toThrow('malformed');
    await expect(verify('')).rejects.toThrow('malformed');
  });
});

describe('googleKeys', () => {
  it('fetches once and keeps the keys for max-age', async () => {
    let calls = 0;
    const fetcher = (async () => {
      calls++;
      return new Response(JSON.stringify({ keys: [g.key] }), { headers: { 'Cache-Control': 'public, max-age=20000' } });
    }) as unknown as typeof fetch;
    expect(await googleKeys(fetcher, 1_000)).toEqual([g.key]);
    expect(await googleKeys(fetcher, 2_000)).toEqual([g.key]);
    expect(calls).toBe(1);
    await googleKeys(fetcher, 1_000 + 20_001_000);
    expect(calls).toBe(2);
  });
});

describe('session cookie', () => {
  const user = '6f1c2a3b-0000-4000-8000-000000000001';
  const secret = 'test-secret-test-secret-test-secret';

  it('round trip, renewed after a day, gone after 90', async () => {
    const value = await signSession(user, NOW, secret);
    expect(await readSession(value, NOW, secret)).toEqual({ userId: user, renew: false });
    expect(await readSession(value, new Date(NOW.getTime() + 2 * 86_400_000), secret)).toEqual({ userId: user, renew: true });
    expect(await readSession(value, new Date(NOW.getTime() + 91 * 86_400_000), secret)).toBeNull();
  });

  it('a changed id, time or secret is refused', async () => {
    const value = await signSession(user, NOW, secret);
    expect(await readSession(value.replace(user, '6f1c2a3b-0000-4000-8000-000000000002'), NOW, secret)).toBeNull();
    const [u, t, s] = value.split('.');
    expect(await readSession(`${u}.${Number(t) + 1}.${s}`, NOW, secret)).toBeNull();
    expect(await readSession(value, NOW, 'another-secret')).toBeNull();
    expect(await readSession('junk', NOW, secret)).toBeNull();
  });
});
