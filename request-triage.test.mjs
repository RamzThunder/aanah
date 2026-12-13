import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { db, sha256 } from './functions/api/_lib.js';
import { onRequest as triage } from './functions/api/request-triage.js';
import { onRequest as admin } from './functions/api/admin/requests.js';
import { onRequest as collab } from './functions/api/admin/collab.js';

function binding(sql) {
  const wrap = (query, args = []) => ({
    bind: (...next) => wrap(query, next),
    all: async () => ({ results: sql.prepare(query).all(...args) }),
    first: async () => sql.prepare(query).get(...args) ?? null,
    run: async () => {
      const stmt = sql.prepare(query);
      return stmt.columns().length ? { results: stmt.all(...args) } : { meta: stmt.run(...args) };
    },
  });
  return { prepare: wrap, batch: async steps => {
    sql.exec('BEGIN');
    try { const result = []; for (const step of steps) result.push(await step.run()); sql.exec('COMMIT'); return result; }
    catch (e) { sql.exec('ROLLBACK'); throw e; }
  } };
}

test('a request becomes a private approval draft or exactly one three-member discussion', async () => {
  const sql = new DatabaseSync(':memory:');
  const key = 'a'.repeat(64);
  const env = { DB: binding(sql), ADMIN_PASSWORD: 'demo-admin', COLLAB_ENABLED: '1' };
  const hit = async (action, { args, token = key, query = '', method, origin } = {}) => {
    const res = await action({ env, request: new Request('https://aanah.example/api/x' + query, {
      method: method || (args ? 'POST' : 'GET'),
      headers: { ...(token && { authorization: 'Bearer ' + token }), ...(args && { 'content-type': 'application/json' }), ...(origin && { origin }) },
      body: args ? JSON.stringify(args) : undefined,
    }) });
    assert.equal(res.headers.get('cache-control'), 'no-store');
    return [res.status, await res.json()];
  };
  assert.equal((await hit(triage))[0], 503);
  env.REQUEST_TRIAGE_TTAT_SHA256 = await sha256(key);
  assert.equal((await hit(triage,{token:null}))[0], 401);
  assert.equal((await hit(triage,{token:'demo-admin'}))[0], 401);
  assert.equal((await hit(admin))[0], 401);
  assert.equal((await hit(collab))[0], 401);
  await db(env);
  const seed = sql.prepare("INSERT INTO requests(created_at,kind,tool,title,body,contact,status,link) VALUES(1,?,'아나',?,'내용','private@example.test','new',?)");
  seed.run('song','예시 곡','https://example.test/song');
  seed.run('idea','예시 제안','https://example.test/private');
  const [, list] = await hit(triage);
  assert.deepEqual(list.requests.map(r=>[r.id,r.link]), [[2,''],[1,'https://example.test/song']]);
  assert.ok(list.requests.every(r=>!Object.hasOwn(r,'contact')&&!Object.hasOwn(r,'images')));
  const stage = {id:1,expected:'new',action:'approval',note:'예시 곡 변경안'};
  assert.equal((await hit(triage,{args:stage,origin:'https://other.example'}))[0],403);
  assert.equal((await hit(triage,{args:{...stage,action:'done'}}))[0],400);
  assert.equal((await hit(triage,{args:{...stage,id:2}}))[0],409);
  assert.equal((await hit(triage,{args:{...stage,expected:'seen'}}))[0],409);
  assert.deepEqual(await hit(triage,{args:stage}),[200,{id:1,status:'approval',collab_topic_id:null}]);
  assert.equal((await hit(triage,{args:stage}))[0],409);
  const discuss = {id:2,expected:'new',action:'discussion',title:'비서실 주제',summary:'개인정보를 포함하지 않는 요약'};
  const [status,result] = await hit(triage,{args:discuss});
  assert.equal(status,200);
  assert.equal(result.status,'discussion');
  assert.equal((await hit(triage,{args:discuss}))[0],409);
  const [, board] = await hit(collab,{token:'demo-admin'});
  assert.equal(board.topics.length,1);
  assert.equal(board.topics[0].id,result.collab_topic_id);
  assert.deepEqual(board.topics[0].round.waiting,['du','mu','ttat']);
  const [, owner] = await hit(admin,{token:'demo-admin'});
  assert.equal(owner.requests.find(r=>r.id===2).collab_topic_id,result.collab_topic_id);
  assert.equal(owner.requests.find(r=>r.id===1).triage_note,'예시 곡 변경안');
  assert.deepEqual((await hit(triage))[1].requests,[]);
  assert.deepEqual((await hit(triage,{query:'?recommendations=1'}))[1].recommendations,[]);
  sql.prepare("INSERT INTO collab_loop_entries(topic_id,round_no,phase,author,body,request_id,created_at) VALUES(?,1,'synthesis','ttat',?,'fixture-final',1)").run(result.collab_topic_id,JSON.stringify({recommendation:'한 가지 권고',reasons:'판단 근거'}));
  sql.prepare("UPDATE collab_loops SET phase='complete' WHERE topic_id=?").run(result.collab_topic_id);
  assert.equal((await hit(triage,{query:'?recommendations=1'}))[1].recommendations[0].recommendation,'한 가지 권고');
  sql.close();
});
