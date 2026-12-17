import { createRemoteJWKSet, jwtVerify } from '../_vendor/jose-runtime.mjs';

const keySets = new Map();
const ownerDomain = /^https:\/\/[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.cloudflareaccess\.com$/;
export function accessEnabled(env, request) {
  if (!env.ANAH_OWNER_ACCESS || env.ANAH_OWNER_ACCESS === '0') return false;
  const host = env.ANAH_OWNER_ACCESS_HOST?.trim().toLowerCase();
  // Preview configuration can be shared across branches: activate only on its exact host.
  return !host || new URL(request.url).hostname === host;
}

export async function validOwner(request, env, verify = jwtVerify) {
  if (env.ANAH_OWNER_ACCESS !== '1' || !accessEnabled(env, request)) return false;
  const issuer = env.ANAH_ACCESS_ISSUER;
  const audience = env.ANAH_ACCESS_AUD;
  const primary = env.ANAH_OWNER_EMAIL?.trim().toLowerCase();
  const backup = env.ANAH_OWNER_BACKUP_EMAIL?.trim().toLowerCase();
  if (!ownerDomain.test(issuer || '') || !audience || !primary) return false;
  if (!['GET','HEAD'].includes(request.method) && request.headers.get('Origin') !== new URL(request.url).origin) return false;
  const token = request.headers.get('Cf-Access-Jwt-Assertion');
  if (!token || token.length > 8192) return false;
  try {
    if (!keySets.has(issuer)) keySets.set(issuer, createRemoteJWKSet(new URL('/cdn-cgi/access/certs', issuer), { timeoutDuration: 3000 }));
    const { payload } = await verify(token, keySets.get(issuer), {
      issuer, audience, algorithms: ['RS256'], requiredClaims: ['exp','iat','sub','type','email'],
    });
    return payload.type === 'app' && typeof payload.email === 'string' && [primary, backup].includes(payload.email.toLowerCase());
  } catch { return false; }
}
