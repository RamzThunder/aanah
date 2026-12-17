import { json } from '../_lib.js';
import { accessEnabled, validOwner } from '../_owner-access.js';

export async function onRequestGet({ request, env }) {
  if (!accessEnabled(env, request)) return json({ mode:'password' });
  if (!(await validOwner(request, env))) return json({ mode:'access', error:'Google 로그인이 필요해요.' }, 401);
  return json({ mode:'access' });
}
