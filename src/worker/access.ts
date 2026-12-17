import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';

const issuer = 'https://webxni.cloudflareaccess.com';
const keys = createRemoteJWKSet(new URL('/cdn-cgi/access/certs', issuer), {
  timeoutDuration: 5_000, cacheMaxAge: 600_000, cooldownDuration: 30_000,
});

export function isLocal(url: URL) {
  return url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
}

// Trust the signed application token, never a user-controlled email header alone.
export async function accessIdentity(request: Request, audience: string | undefined, getKey: JWTVerifyGetKey = keys) {
  const assertion = request.headers.get('cf-access-jwt-assertion');
  if (!audience || !assertion || assertion.length > 16_384) return null;
  try {
    const { payload } = await jwtVerify(assertion, getKey, {
      issuer, audience, algorithms: ['RS256'], requiredClaims: ['exp', 'iat', 'type'],
      clockTolerance: 5,
    });
    if (payload.iat! > Date.now() / 1000 + 5 || payload.type !== 'app') return null;
    if (!payload.email && typeof payload.common_name === 'string' && payload.common_name) {
      return { service: payload.common_name };
    }
    const email = typeof payload.email === 'string' && payload.email.trim().toLowerCase();
    const header = request.headers.get('cf-access-authenticated-user-email')?.trim().toLowerCase();
    if (!email || !email.includes('@') || (header && header !== email) || !payload.sub) return null;
    return email;
  } catch {
    return null;
  }
}
