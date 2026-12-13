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
      run: async () => { const task = stmt(); return task.columns().length ? { results: task.all(...values) } : { meta: task.run(...values) }; },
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

test('an existing topic proceeds through private drafts, cross-review and one synthesis', async () => {
  const sql = new DatabaseSync(':memory:');
  const env = {DB:sqliteBinding(sql),ADMIN_PASSWORD:'admin',COLLAB_ENABLED:'1'};
  for (const actor of ['mu','du','ttat']) env['COLLAB_'+actor.toUpperCase()+'_SHA256']=await sha256(actor);
  async function call(actor, input, q='') {
    const r=await onRequest({env,request:new Request('https://example.test/api/admin/collab'+q,{
      method:input?'POST':'GET', headers:{authorization:'Bearer '+actor,'content-type':'application/json'},body:input?JSON.stringify(input):undefined,
    })});
    return { status:r.status, data:await r.json() };
  }
  const topics=async (actor,q='')=>(await call(actor,null,q)).data.topics;
  const create=await call('admin',{action:'create',title:'첫 공격권',body:'근거를 검토해 주세요.',assignees:['du','mu','ttat'],request_id:'round-test-create'});
  assert.equal(create.status,201);
  const id=create.data.id;
  const legacy=await call('mu',{action:'reply',id,body:'기존 메모',request_id:'legacy-test-01'});
  assert.equal(legacy.status,201);
  assert.equal((await call('mu',{action:'start-round',id,lead:'ttat'})).status,403);
  assert.equal((await call('admin',{action:'start-round',id,lead:'ttat'})).data.phase,'draft');
  assert.equal((await call('admin',{action:'decide',id,decision:'너무 이른 결정'})).status,409);
  const draft=(actor)=>({action:'round-entry',id,phase:'draft',body:'추천 초안: '+actor,request_id:'draft-test-'+actor});
  const review=(actor,peer)=>({action:'round-entry',id,phase:'review',peer,body:'다른 초안을 검토하고 제안 수정: '+actor,request_id:'review-test-'+actor});
  assert.equal((await call('mu',draft('mu'))).data.phase,'draft');
  assert.equal((await topics('du'))[0].round.entries.length,0);
  assert.equal((await topics('du'))[0].replies[0].body,'기존 메모');
  assert.deepEqual((await topics('du'))[0].round.waiting,['du','ttat']);
  assert.equal((await topics('admin'))[0].round.entries.length,1);
  assert.deepEqual(await topics('mu','?mine=1'),[]);
  assert.equal((await call('mu',review('mu','mu'))).status,400);
  assert.equal((await call('du',draft('du'))).data.phase,'draft');
  assert.equal((await call('ttat',draft('ttat'))).data.phase,'review');
  assert.equal((await call('ttat',draft('ttat'))).data.phase,'review');
  assert.equal((await topics('du','?mine=1'))[0].round.entries.length,3);
  assert.equal((await call('mu',review('mu','du'))).data.phase,'review');
  assert.equal((await call('du',review('du','ttat'))).data.phase,'review');
  assert.equal((await call('ttat',review('ttat','mu'))).data.phase,'synthesis');
  assert.deepEqual(await topics('du','?mine=1'),[]);
  assert.deepEqual((await topics('ttat','?mine=1'))[0].round.waiting,['ttat']);
  const synth={action:'synthesize',id,recommendation:'첫 공격권만 미션 5개',reasons:'실제 참여 기회를 늘리기 위해',tests:'15~20분 실제 사용률 비교',open_question:'함정은 다음 안건',request_id:'synth-test-01'};
  assert.equal((await call('du',synth)).status,403);
  assert.equal((await call('ttat',synth)).data.phase,'complete');
  assert.equal((await call('ttat',synth)).data.phase,'complete');
  assert.equal((await call('ttat',{...synth,request_id:'synth-test-02'})).status,409);
  assert.equal((await topics('admin','?mine=1'))[0].round.final_text.recommendation,synth.recommendation);
  assert.equal((await call('admin',{action:'decide',id,decision:'참여 기회부터 검증'})).status,200);
  assert.deepEqual(await topics('admin','?mine=1'),[]);
  sql.close();
});

test('agent browser invites and runner keys are one-topic scoped and revocable', async () => {
  const sql=new DatabaseSync(':memory:');
  const origin='https://example.test';
  const root=origin+'/api/admin/collab';
  const env={DB:sqliteBinding(sql),ADMIN_PASSWORD:'fixture-admin',COLLAB_ENABLED:'1'};
  async function call(body,{admin=false,cookie,reqOrigin=origin,query='',bearer}={}){
    const r=await onRequest({env,request:new Request(root+query,{
      method:body?'POST':'GET',headers:{
        ...(admin&&{authorization:'Bearer fixture-admin'}),...(bearer&&{authorization:'Bearer '+bearer}),...(cookie&&{cookie}),
        ...(body&&{origin:reqOrigin,'content-type':'application/json'}),
      },body:body?JSON.stringify(body):undefined,
    })});return {status:r.status,data:await r.json(),cookie:r.headers.get('set-cookie')};
  }
  async function create(suffix){
    return (await call({action:'create',title:'안건 '+suffix,body:'검토 '+suffix,assignees:['ttat','du','mu'],request_id:'create-fixture-'+suffix},{admin:true})).data.id;
  }
  const one=await create('one'),two=await create('two');
  assert.equal((await call({action:'start-round',id:one,lead:'ttat'},{admin:true})).status,200);
  const req={action:'invite-browser',id:one,role:'mu'};
  assert.equal((await call(req)).status,401);
  assert.equal((await call({...req,role:'admin'},{admin:true})).status,404);
  const invite=(await call(req,{admin:true})).data.code;
  assert.match(invite,/^[a-f0-9]{64}$/);
  assert.equal((await call({invite},{query:'?join=1',reqOrigin:'https://other.test'})).status,403);
  const init=await call({invite},{query:'?join=1'});
  assert.equal(init.status,200);
  assert.equal(init.data.viewer,'mu');
  assert.match(init.cookie,/; Secure; HttpOnly; SameSite=Strict$/);
  assert.equal((await call({invite},{query:'?join=1'})).status,401);
  const cookie=init.cookie.split(';')[0];
  const view=await call(null,{cookie});
  assert.deepEqual(view.data.topics.map(t=>t.id),[one]);
  assert.equal(view.data.viewer,'mu');
  assert.equal((await call({action:'decide',id:one,decision:'승인'},{cookie})).status,403);
  assert.equal((await call({action:'round-entry',id:two,phase:'draft',body:'다른 안건',request_id:'draft-bad-two'},{cookie})).status,403);
  const draft={action:'round-entry',id:one,phase:'draft',body:'뮤 입장',request_id:'draft-mu-one',actor:'admin'};
  assert.equal((await call(draft,{cookie,reqOrigin:'https://other.test'})).status,403);
  assert.equal((await call(draft,{cookie})).status,200);
  assert.equal((await call(null,{cookie})).data.topics[0].round.entries[0].author,'mu');
  assert.equal((await call({action:'revoke-browser',id:one,role:'mu'},{admin:true})).status,200);
  assert.equal((await call(null,{cookie})).status,401);
  const bearer='d'.repeat(64),hash=await sha256(bearer);
  assert.equal((await call({action:'register-runner',id:one,role:'ttat',hash},{admin:true})).status,200);
  assert.equal((await call({action:'register-runner',id:two,role:'du',hash},{admin:true})).status,409);
  const pending=await call(null,{bearer,query:'?mine=1'});
  assert.equal(pending.data.viewer,'ttat');
  assert.deepEqual(pending.data.topics.map(t=>t.id),[one]);
  assert.equal((await call({action:'round-entry',id:one,phase:'draft',body:'땃 의견',request_id:'draft-ttat-one'},{bearer})).status,200);
  assert.equal((await call({action:'start-round',id:two,lead:'ttat'},{bearer})).status,403);
  assert.equal((await call({action:'revoke-browser',id:one,role:'ttat'},{admin:true})).status,200);
  assert.equal((await call(null,{bearer})).status,401);
  sql.close();
});
