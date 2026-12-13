import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { onRequest } from './functions/api/admin/collab.js';
import { sha256 } from './functions/api/_lib.js';

export function sqliteBinding(sqlite) {
  function wrap(sql, values = []) {
    const stmt = () => sqlite.prepare(sql);
    return {
      bind: (...args) => wrap(sql, args),
      all: async () => ({ results: stmt().all(...values) }),
      first: async () => stmt().get(...values) ?? null,
      run: async () => ({ meta: stmt().run(...values) }),
    };
  }
  return { prepare: wrap, batch: async stmts => {
    sqlite.exec('BEGIN');
    try { const result = await Promise.all(stmts.map(stmt => stmt.run())); sqlite.exec('COMMIT'); return result; }
    catch (error) { sqlite.exec('ROLLBACK'); throw error; }
  } };
}

test('lit-war pilot: access, assignment, threaded replies, admin decision', async () => {
  const sql = new DatabaseSync(':memory:');
  const env = { DB: sqliteBinding(sql), ADMIN_PASSWORD: 'fixture-admin', COLLAB_ENABLED: '1',
    COLLAB_DU_SHA256: await sha256('fixture-du'), COLLAB_MU_SHA256: await sha256('fixture-mu'),
    COLLAB_TTAT_SHA256: await sha256('fixture-ttat') };
  const hit = async (token, input, query = '', extra = {}) => {
    const request = new Request('https://aanah.fyi/api/admin/collab' + query, {
      method: input ? 'POST' : 'GET',
      headers: { ...(token && { authorization: 'Bearer ' + token }), ...(input && { 'content-type': 'application/json' }), ...extra },
      body: input ? JSON.stringify(input) : undefined,
    });
    const res = await onRequest({ request, env });
    assert.equal(res.headers.get('cache-control'), 'no-store');
    return [res.status, await res.json()];
  };
  assert.equal((await hit(null))[0], 401);
  assert.equal((await hit('wrong'))[0], 401);
  assert.equal(sql.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE name LIKE 'collab_%'").get().n, 0);
  env.COLLAB_ENABLED = '0';
  assert.equal((await hit('fixture-admin'))[0], 503);
  env.COLLAB_ENABLED = '1';

  const topic = { action: 'create', title: '첫 공격권', body: '미션 5개?', assignees: ['du','ttat'], request_id: 'test-creation', author: 'admin' };
  assert.equal((await hit('fixture-mu', topic, '', { origin: 'https://other.example' }))[0], 403);
  assert.equal((await hit('fixture-mu', { ...topic, body: 'a'.repeat(25000) }))[0], 400);
  assert.equal((await hit('fixture-mu', { ...topic, assignees: ['du','du'] }))[0], 400);
  const [created, item] = await hit('fixture-mu', topic);
  assert.equal(created, 201);
  assert.deepEqual((await hit('fixture-mu', topic))[1], item);
  const inbox = async (token, query = '?mine=1') => (await hit(token, null, query))[1].topics;
  let [pending] = await inbox('fixture-du');
  assert.deepEqual(pending.waiting, ['du','ttat']);
  assert.equal(pending.author, 'mu');
  assert.equal(pending.status, 'waiting');
  assert.equal(pending.project, 'lit-war');
  assert.equal(pending.request_id, undefined);
  assert.deepEqual(await inbox('fixture-mu'), []);
  assert.deepEqual(await inbox('fixture-admin'), []);
  const id = item.id;
  assert.equal((await hit('fixture-du', {action:'decide', id, decision:'5개'}))[0], 403);
  const reply = { action:'reply', id, body:'5개 찬성', request_id:'test-reply-du', author:'ttat' };
  const [replied, answer] = await hit('fixture-du', reply);
  assert.equal(replied, 201);
  assert.deepEqual((await hit('fixture-du', reply))[1], answer);
  assert.deepEqual(await inbox('fixture-du'), []);
  [pending] = await inbox('fixture-ttat');
  assert.deepEqual(pending.waiting, ['ttat']);
  assert.equal(pending.replies.length, 1);
  assert.equal(pending.replies[0].author, 'du');
  assert.equal((await hit('fixture-ttat',{...reply, request_id:'test-reply-ttat'}))[0], 201);
  const [review] = await inbox('fixture-admin');
  assert.equal(review.status, 'review');
  assert.equal((await hit('fixture-admin', {action:'decide', id, decision:'15~20분 테스트부터'}))[0], 200);
  assert.equal((await hit('fixture-ttat',{...reply, request_id:'test-after-close'}))[0], 409);
  assert.deepEqual(await inbox('fixture-admin'), []);
  const [closed] = await inbox('fixture-admin','');
  assert.equal(closed.status, 'decided');
  assert.equal(closed.replies.length, 2);
  assert.deepEqual(await inbox('fixture-admin','?before=' + id), []);
  sql.close();
});
