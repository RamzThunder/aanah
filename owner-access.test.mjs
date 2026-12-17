import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPair, SignJWT } from 'jose';
import { jwtVerify } from './functions/_vendor/jose-runtime.mjs';
import { accessEnabled, validOwner } from './functions/api/_owner-access.js';
import { isAdmin } from './functions/api/_lib.js';
import { onRequest as middleware } from './functions/_middleware.js';
import { onRequestGet as session } from './functions/api/owner/session.js';
import { onRequest as ownerCollab } from './functions/api/owner/collab.js';

const env = {
  ANAH_OWNER_ACCESS:'1', ANAH_ACCESS_ISSUER:'https://example-team.cloudflareaccess.com',
  ANAH_OWNER_ACCESS_HOST:'aanah.example.test', ANAH_OWNER_BACKUP_EMAIL:'backup@example.test',
  ANAH_ACCESS_AUD:'synthetic-audience', ANAH_OWNER_EMAIL:'owner@example.test', ADMIN_PASSWORD:'synthetic-legacy',
};
const origin = 'https://aanah.example.test';
const { publicKey, privateKey } = await generateKeyPair('RS256');
const verify = (token, ignored, options) => jwtVerify(token, publicKey, options);
const tokenFor = ({ email=env.ANAH_OWNER_EMAIL, aud=env.ANAH_ACCESS_AUD, type='app', lifetime='5m' }={}) =>
  new SignJWT({ email, type }).setProtectedHeader({ alg:'RS256' }).setIssuer(env.ANAH_ACCESS_ISSUER)
    .setAudience(aud).setSubject('synthetic-id').setIssuedAt().setExpirationTime(lifetime).sign(privateKey);
const request = (path='/admin', headers={}, method='GET') => new Request(origin+path, {headers,method});
const header = async changes => ({'Cf-Access-Jwt-Assertion':await tokenFor(changes)});

test('requires valid signed app assertion for the configured account', async () => {
  assert.equal(await validOwner(request('/admin',await header()),env,verify),true);
  assert.equal(await validOwner(request('/admin',await header({email:env.ANAH_OWNER_BACKUP_EMAIL})),env,verify),true);
  assert.equal(await validOwner(request('/admin',await header({email:env.ANAH_OWNER_BACKUP_EMAIL})),{...env,ANAH_OWNER_EMAIL:''},verify),false);
  for (const changes of [{email:'other@example.test'},{aud:'different'},{type:'org'},{lifetime:'1s ago'}])
    assert.equal(await validOwner(request('/admin',await header(changes)),env,verify),false);
  assert.equal(await validOwner(request('/admin',await header()),{...env,ANAH_ACCESS_AUD:''},verify),false);
});
test('validates browser origin before accepting an owner write',async () => {
  const headers=await header();
  assert.equal(await validOwner(request('/api/owner/collab',headers,'POST'),env,verify),false);
  assert.equal(await validOwner(request('/api/owner/collab',{...headers,Origin:origin},'POST'),env,verify),true);
});
test('legacy remains unchanged until Access is enabled; no password fallback in Access mode',async () => {
  const req=request('/api/admin/requests',{Authorization:'Bearer '+env.ADMIN_PASSWORD});
  assert.equal(accessEnabled({}),false);
  assert.equal(await isAdmin(req,{ADMIN_PASSWORD:env.ADMIN_PASSWORD}),true);
  assert.equal(await isAdmin(req,env),false);
});
test('page aliases require owner authentication; public quiz stays reachable',async () => {
  const next=()=>new Response('normal');
  for(const path of ['/admin','/admin.html','/admin/','/admin-collab','/admin-collab.html','/admin-collab/'])
    assert.equal((await middleware({request:request(path),env,next})).status,403);
  assert.equal(await (await middleware({request:request('/intro-quiz/'),env,next})).text(),'normal');
});
test('owner session and private collab entry reject unsigned access',async () => {
  assert.deepEqual(await (await session({request:request('/api/owner/session'),env:{}})).json(),{mode:'password'});
  assert.equal((await session({request:request('/api/owner/session'),env})).status,401);
  assert.equal((await ownerCollab({request:request('/api/owner/collab'),env})).status,401);
});

test('shared preview variables leave other hosts in legacy mode', async () => {
  const other = new Request('https://other.example.test/api/owner/session');
  assert.equal(accessEnabled(env,other),false);
  assert.deepEqual(await (await session({request:other,env})).json(),{mode:'password'});
  assert.equal(await validOwner(other,env,verify),false);
});
