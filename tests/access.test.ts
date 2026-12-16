import { describe, expect, it } from 'vitest';
import { generateKeyPair, SignJWT } from 'jose';
import { accessIdentity } from '../src/worker/access';
import { handleRequest } from '../src/worker/router';

const preview = 'https://webxni-studio-preview.emarketwizdigit.workers.dev/api/session';
describe('deployed identity boundary', () => {
  for (const mode of ['preview', 'production', 'development', 'test', undefined]) {
    it(`never issues the local admin session on a public host (${mode})`, async () => {
      const result = await handleRequest(new Request(preview, {
        headers: { 'x-webxni-test-user-id': 'user-webxni-admin', 'cf-access-authenticated-user-email': 'test@example.test', 'cf-access-jwt-assertion': 'invalid' },
      }), { APP_ENV: mode, ACCESS_AUD: 'preview' });
      expect(result.status).toBe(401);
      expect(await result.text()).not.toContain('webxni_admin');
    });
  }

  it('requires a valid signature, subject, issuer, lifetime, application audience and matching email', async () => {
    const { privateKey, publicKey } = await generateKeyPair('RS256');
    const now = Math.floor(Date.now() / 1000);
    const sign = async (extra = {}) => new SignJWT({
      type: 'app', email: 'Test@example.test', sub: 'example-id', iat: now, exp: now + 600,
      aud: ['preview'], iss: 'https://webxni.cloudflareaccess.com', ...extra,
    }).setProtectedHeader({ alg: 'RS256' }).sign(privateKey);
    const identity = async (token: string, header = 'test@example.test') => accessIdentity(new Request(preview, {
      headers: { 'cf-access-authenticated-user-email': header, 'cf-access-jwt-assertion': token },
    }), 'preview', async () => publicKey);
    const valid = await sign();
    expect(await identity(valid)).toBe('test@example.test');
    expect(await identity(valid, 'other@example.test')).toBeNull();
    for (const claim of [{ iss: 'https://unrelated.example.test' }, { aud: ['production'] },
      { exp: now - 100 }, { nbf: now + 300 }, { sub: '' }, { type: 'org' }, { iat: now + 99 }]) {
      expect(await identity(await sign(claim))).toBeNull();
    }
    expect(await identity(valid.slice(0, -10) + 'untrusted')).toBeNull();
  });

  it('rejects cross-site requests before any database work', async () => {
    const result = await handleRequest(new Request('https://studio.webxni.com/api/businesses/daniels/onboarding', {
      method: 'POST', headers: { origin: 'https://unrelated.example.test' },
    }), { APP_ENV: 'production' });
    expect(result.status).toBe(403);
  });
});
