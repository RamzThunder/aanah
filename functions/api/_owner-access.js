import { createRemoteJWKSet, jwtVerify } from '../_vendor/jose-runtime.mjs';

const keySets = new Map();
const ownerDomain = /^https:\/\/[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.cloudflareaccess\.com$/;
export const accessEnabled = env => Boolean(env.ANAH_OWNER_ACCESS && env.ANAH_OWNER_ACCESS !== '0');

export async function validOwner(request, env, verify = jwtVerify) {
  if (env.ANAH_OWNER_ACCESS !== '1') return false;
  const issuer = env.ANAH_ACCESS_ISSUER;
  const audience = env.ANAH_ACCESS_AUD;
  const email = env.ANAH_OWNER_EMAIL?.trim().toLowerCase();
  if (!ownerDomain.test(issuer || '') || !audience || !email) return false;
  if (!['GET','HEAD'].includes(request.method) && request.headers.get('Origin') !== new URL(request.url).origin) return false;
  const token = request.headers.get('Cf-Access-Jwt-Assertion');
  if (!token || token.length > 8192) return false;
  try {
    if (!keySets.has(issuer)) keySets.set(issuer, createRemoteJWKSet(new URL('/cdn-cgi/access/certs', issuer), { timeoutDuration: 3000 }));
    const { payload } = await verify(token, keySets.get(issuer), {
      issuer, audience, algorithms: ['RS256'], requiredClaims: ['exp','iat','sub','type','email'],
    });
    return payload.type === 'app' && typeof payload.email === 'string' && payload.email.toLowerCase() === email;
  } catch { return false; }
}
