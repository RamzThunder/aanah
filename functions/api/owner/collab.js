import { json } from '../_lib.js';
import { validOwner } from '../_owner-access.js';
import { onRequest as collab } from '../admin/collab.js';

export async function onRequest(context) {
  if (!(await validOwner(context.request, context.env))) return json({ error:'관리자 Google 로그인이 필요해요.' }, 401);
  // The shared handler remains available to assistant sessions at its original URL.
  return collab(context);
}
