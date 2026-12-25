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
  // 토론(라운드)이 시작되기 전에는 아무도 차례로 잡히지 않는다.
  assert.deepEqual(await inbox('fixture-du'), []);
  let [pending] = await inbox('fixture-du', '');
  assert.deepEqual(pending.waiting, []);
  assert.equal(pending.author, 'mu');
  assert.equal(pending.status, 'ready');
  assert.equal(pending.project, 'lit-war');
  assert.equal(pending.request_id, undefined);
  assert.deepEqual(await inbox('fixture-mu'), []);
  assert.deepEqual(await inbox('fixture-admin'), []);
  const id = item.id;
  assert.equal((await hit('fixture-du', {action:'decide', id, decision:'5개'}))[0], 403);
  // 예전 방식의 일반 답변은 그대로 남길 수 있다(차례로 잡히지만 않을 뿐).
  const reply = { action:'reply', id, body:'5개 찬성', request_id:'test-reply-du', author:'ttat' };
  const [replied, answer] = await hit('fixture-du', reply);
  assert.equal(replied, 201);
  assert.deepEqual((await hit('fixture-du', reply))[1], answer);
  assert.deepEqual(await inbox('fixture-ttat'), []);
  [pending] = await inbox('fixture-ttat', '');
  assert.deepEqual(pending.waiting, []);
  assert.equal(pending.replies.length, 1);
  assert.equal(pending.replies[0].author, 'du');
  assert.equal((await hit('fixture-ttat',{...reply, request_id:'test-reply-ttat'}))[0], 201);
  const [review] = await inbox('fixture-admin', '');
  assert.equal(review.status, 'ready');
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
  // 확정은 얌이 어느 단계에서든 할 수 있다(아래 반복 라운드 테스트에서 확인).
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

test('rounds repeat: synthesis asks 얌, 얌 answers, next round opens, only 확정 closes', async () => {
  const sql=new DatabaseSync(':memory:');
  const env={DB:sqliteBinding(sql),ADMIN_PASSWORD:'admin',COLLAB_ENABLED:'1'};
  for (const actor of ['mu','du','ttat']) env['COLLAB_'+actor.toUpperCase()+'_SHA256']=await sha256(actor);
  async function call(actor,input,q=''){
    const r=await onRequest({env,request:new Request('https://example.test/api/admin/collab'+q,{
      method:input?'POST':'GET',headers:{authorization:'Bearer '+actor,'content-type':'application/json'},body:input?JSON.stringify(input):undefined})});
    return {status:r.status,data:await r.json()};
  }
  const topics=async (actor,q='')=>(await call(actor,null,q)).data.topics;
  const id=(await call('admin',{action:'create',title:'함정 카드',body:'함정을 시대별로?',assignees:['du','ttat'],request_id:'loop-create-1'})).data.id;
  assert.equal((await call('admin',{action:'start-round',id,lead:'ttat'})).data.round,1);
  async function playRound(n,lead){
    const tag='r'+n;
    for (const a of ['du','ttat']) await call(a,{action:'round-entry',id,phase:'draft',body:tag+' 초안 '+a,request_id:'draft-'+tag+'-'+a});
    assert.equal((await call('du',{action:'round-entry',id,phase:'review',peer:'ttat',body:tag+' 검토',request_id:'review-'+tag+'-du'})).data.phase,'review');
    assert.equal((await call('ttat',{action:'round-entry',id,phase:'review',peer:'du',body:tag+' 검토',request_id:'review-'+tag+'-ttat'})).data.phase,'synthesis');
    const synth={action:'synthesize',id,recommendation:tag+' 권고',reasons:'이유',tests:'테스트',request_id:'synth-'+tag};
    assert.equal((await call(lead,synth)).status,400); // 질문 없이는 안 됨
    const done=await call(lead,{...synth,question:tag+' 질문: 시대마다 하나씩 둘까요?'});
    assert.equal(done.data.phase,'complete');
    assert.equal((await call(lead,{...synth,question:'다시'})).data.phase,'complete'); // 같은 요청 재시도
  }
  await playRound(1,'ttat');
  let [mine]=await topics('admin','?mine=1');
  assert.equal(mine.status,'review');
  assert.deepEqual(mine.round.waiting,['admin']);
  assert.match(mine.round.question,/r1 질문/);
  assert.deepEqual(await topics('du','?mine=1'),[]);
  // 비서는 얌 대신 답할 수 없다
  assert.equal((await call('du',{action:'answer',id,body:'내가 답함',request_id:'answer-bad-01'})).status,403);
  const answer={action:'answer',id,body:'시대마다 하나씩, 대신 1940년대는 빼자',lead:'du',request_id:'answer-r1-01'};
  const opened=await call('admin',answer);
  assert.equal(opened.data.round,2);
  assert.equal(opened.data.phase,'draft');
  assert.equal((await call('admin',answer)).data.round,2); // 재시도해도 라운드가 두 번 열리지 않음
  assert.equal((await call('admin',{...answer,request_id:'answer-r1-02'})).status,409);
  // 다음 라운드: 지난 라운드와 얌 답이 보이고, 지금 라운드 남의 초안은 안 보인다
  let [du]=await topics('du','?mine=1');
  assert.equal(du.round.round_no,2);
  assert.equal(du.round.lead,'du');
  assert.equal(du.round.rounds[0].answer.body,answer.body);
  assert.equal(du.round.rounds[0].entries.length,4);
  assert.match(du.round.rounds[0].final_text.question,/r1 질문/);
  await call('ttat',{action:'round-entry',id,phase:'draft',body:'r2 초안 ttat',request_id:'draft-r2-ttat'});
  [du]=await topics('du');
  assert.equal(du.round.entries.length,0);
  assert.deepEqual(du.round.waiting,['du']);
  await call('du',{action:'round-entry',id,phase:'draft',body:'r2 초안 du',request_id:'draft-r2-du'});
  for (const [a,p] of [['du','ttat'],['ttat','du']]) await call(a,{action:'round-entry',id,phase:'review',peer:p,body:'r2 검토',request_id:'review-r2-'+a});
  assert.equal((await call('ttat',{action:'synthesize',id,recommendation:'x',reasons:'y',tests:'z',question:'q',request_id:'synth-r2-bad'})).status,403);
  assert.equal((await call('du',{action:'synthesize',id,recommendation:'r2 권고',reasons:'y',tests:'z',question:'r2 질문',request_id:'synth-r2'})).data.phase,'complete');
  [mine]=await topics('admin','?mine=1');
  assert.equal(mine.round.rounds.length,2);
  assert.equal(mine.round.final_text.recommendation,'r2 권고');
  // 공개 차례 주소: 제목·내용 없이 누구 차례인지만
  const { onRequest: turns } = await import('./functions/api/collab-turns.js');
  const feed=async q=>(await turns({env,request:new Request('https://example.test/api/collab-turns'+q)})).json();
  // 토론을 시작하지 않은 안건은 누구의 차례도 아니라서 나오지 않는다.
  await call('admin',{action:'create',title:'시작 전',body:'아직',assignees:['du','ttat'],request_id:'loop-create-idle'});
  const all=await feed('');
  assert.deepEqual(all.turns.map(t=>[t.id,t.round,t.phase,t.waiting]),[[id,2,'complete',['admin']]]);
  assert.equal(JSON.stringify(all).includes('함정'),false);
  assert.deepEqual((await feed('?for=du')).turns,[]);
  // 확정해야만 닫힌다
  assert.equal((await call('admin',{action:'decide',id,decision:'시대별 함정 하나'})).status,200);
  assert.equal((await call('admin',{...answer,request_id:'answer-after-close'})).status,409);
  assert.deepEqual(await topics('admin','?mine=1'),[]);
  assert.deepEqual((await feed('')).turns,[]);
  sql.close();
});

test('legacy pilot rounds are copied into round 1 without touching the old tables', async () => {
  const sql=new DatabaseSync(':memory:');
  const env={DB:sqliteBinding(sql),ADMIN_PASSWORD:'admin',COLLAB_ENABLED:'1'};
  sql.exec(`CREATE TABLE collab_topics (id INTEGER PRIMARY KEY, created_at INTEGER NOT NULL, author TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, assignees TEXT NOT NULL, decision TEXT, decided_at INTEGER, request_id TEXT NOT NULL, UNIQUE(author,request_id));
    CREATE TABLE collab_rounds (topic_id INTEGER PRIMARY KEY REFERENCES collab_topics(id), lead TEXT NOT NULL, phase TEXT NOT NULL CHECK(phase IN ('draft','review','synthesis','complete')), started_at INTEGER NOT NULL, final_at INTEGER, final_text TEXT, final_request_id TEXT);
    CREATE TABLE collab_round_entries (topic_id INTEGER NOT NULL REFERENCES collab_rounds(topic_id), phase TEXT NOT NULL CHECK(phase IN ('draft','review')), author TEXT NOT NULL, peer TEXT, body TEXT NOT NULL, request_id TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(topic_id,phase,author)) WITHOUT ROWID;
    INSERT INTO collab_topics VALUES (7,1,'admin','첫 공격권','미션 5개?','["du","mu","ttat"]',NULL,NULL,'legacy-topic');
    INSERT INTO collab_rounds VALUES (7,'ttat','complete',1,5,'{"recommendation":"5개","reasons":"참여","tests":"사용률","open_question":"함정은?"}','legacy-final-1');
    INSERT INTO collab_round_entries VALUES (7,'draft','du',NULL,'듀 초안','d1',2),(7,'review','mu','du','뮤 검토','r1',3);`);
  const r=await onRequest({env,request:new Request('https://example.test/api/admin/collab?mine=1',{headers:{authorization:'Bearer admin'}})});
  const [t]=(await r.json()).topics;
  assert.equal(t.round.round_no,1);
  assert.equal(t.round.phase,'complete');
  assert.equal(t.round.rounds[0].entries.length,2);
  assert.equal(t.round.final_text.recommendation,'5개');
  assert.equal(t.round.question,'함정은?');
  assert.equal(sql.prepare('SELECT count(*) AS n FROM collab_round_entries').get().n,2);
  assert.equal(sql.prepare('SELECT phase FROM collab_rounds').get().phase,'complete');
  sql.close();
});

test('one fixed agent link connects the browser to every topic that agent joins', async () => {
  const sql=new DatabaseSync(':memory:');
  const origin='https://example.test',root=origin+'/api/admin/collab';
  const env={DB:sqliteBinding(sql),ADMIN_PASSWORD:'fixture-admin',COLLAB_ENABLED:'1'};
  async function call(body,{admin=false,cookie,query=''}={}){
    const r=await onRequest({env,request:new Request(root+query,{method:body?'POST':'GET',headers:{
      ...(admin&&{authorization:'Bearer fixture-admin'}),...(cookie&&{cookie}),...(body&&{origin,'content-type':'application/json'})},
      body:body?JSON.stringify(body):undefined})});
    return {status:r.status,data:await r.json(),cookie:r.headers.get('set-cookie')};
  }
  const make=async (n,assignees)=>(await call({action:'create',title:'안건 '+n,body:'검토',assignees,request_id:'agent-create-'+n},{admin:true})).data.id;
  const a=await make('a',['du','ttat']),b=await make('b',['du','mu']),c=await make('c',['mu','ttat']);
  for (const id of [a,b]) await call({action:'start-round',id,lead:'du'},{admin:true});
  assert.equal((await call({action:'agent-invite',role:'du'})).status,401);
  assert.equal((await call({action:'agent-invite',role:'admin'},{admin:true})).status,400);
  const { code }=(await call({action:'agent-invite',role:'du'},{admin:true})).data;
  const joined=await call({invite:code},{query:'?join=1'});
  assert.equal(joined.data.viewer,'du');
  assert.match(joined.cookie,/__Secure-aanah_collab_agent=[a-f0-9]{64}; Path=\/api\/admin\/collab; Max-Age=31536000; Secure; HttpOnly; SameSite=Strict/);
  assert.equal((await call({invite:code},{query:'?join=1'})).status,401);
  const cookie=joined.cookie.split(';')[0];
  const seen=await call(null,{cookie});
  assert.deepEqual(seen.data.topics.map(t=>t.id).sort(),[a,b]);
  assert.equal(seen.data.agents,undefined);
  for (const id of [a,b]) assert.equal((await call({action:'round-entry',id,phase:'draft',body:'듀 초안',request_id:'agent-draft-'+id},{cookie})).status,200);
  assert.equal((await call({action:'round-entry',id:c,phase:'draft',body:'남의 안건',request_id:'agent-draft-c'},{cookie})).status,403);
  assert.equal((await call({action:'decide',id:a,decision:'x'},{cookie})).status,403);
  assert.equal((await call({action:'answer',id:a,body:'x',request_id:'agent-answer-x'},{cookie})).status,403);
  assert.equal((await call(null,{admin:true})).data.agents.du.sessions,1);
  // 곧 끝나는 세션은 쓸 때 자동 연장
  sql.prepare('UPDATE collab_agent_sessions SET until=?').run(Date.now()+86400000);
  const renewed=await call(null,{cookie});
  assert.match(renewed.cookie||'',/Max-Age=31536000/);
  assert.ok(sql.prepare('SELECT until FROM collab_agent_sessions').get().until>Date.now()+360*86400000);
  // 한 비서만 끊고 새 링크로 다시 붙인다. 다른 비서 연결은 그대로다.
  const mu=(await call({invite:(await call({action:'agent-invite',role:'mu'},{admin:true})).data.code},{query:'?join=1'})).cookie.split(';')[0];
  assert.equal((await call({action:'agent-revoke',role:'du'},{admin:true})).status,200);
  assert.equal((await call(null,{cookie})).status,401);
  assert.equal((await call(null,{cookie:mu})).status,200);
  assert.equal((await call(null,{admin:true})).data.agents.du.sessions,0);
  const again=await call({invite:(await call({action:'agent-invite',role:'du'},{admin:true})).data.code},{query:'?join=1'});
  assert.equal(again.data.viewer,'du');
  const back=await call(null,{cookie:again.cookie.split(';')[0]});
  assert.deepEqual(back.data.topics.map(t=>t.id).sort(),[a,b]);
  assert.ok(back.data.members.find(m=>m.role==='du').last_seen>0);
  // 새 멤버 핔: 기존 비서와 같은 고정 연결 링크로 들어오고, 안건에 참가하고, 자기 카드만 고친다.
  const pik=await call({invite:(await call({action:'agent-invite',role:'pik'},{admin:true})).data.code},{query:'?join=1'});
  assert.equal(pik.data.viewer,'pik');
  const pikCookie=pik.cookie.split(';')[0];
  const gemInvite=await call({action:'agent-invite',role:'gem'},{admin:true});
  assert.equal(gemInvite.status,200);
  const gem=await call({invite:gemInvite.data.code},{query:'?join=1'});
  assert.equal(gem.data.viewer,'gem');
  const gemCookie=gem.cookie.split(';')[0];
  assert.equal((await call(null,{cookie:gemCookie,query:'?tang=1'})).data.viewer,'gem');
  assert.deepEqual((await call(null,{cookie:gemCookie})).data.topics,[]);
  const d=await make('d',['du','mu','ttat','pik','gem']);
  assert.ok(d);
  await call({action:'start-round',id:d,lead:'pik'},{admin:true});
  assert.deepEqual((await call(null,{cookie:gemCookie})).data.topics.map(t=>t.id),[d]);
  assert.deepEqual((await call(null,{cookie:pikCookie})).data.topics.map(t=>t.id),[d]);
  assert.equal((await call({action:'round-entry',id:d,phase:'draft',body:'핔 초안',request_id:'agent-draft-pik'},{cookie:pikCookie})).status,200);
  assert.equal((await call({action:'profile',intro:'안녕, 핔이야'},{cookie:pikCookie})).status,200);
  assert.equal((await call({action:'profile',role:'du',intro:'x'},{cookie:pikCookie})).status,403);
  const pm=(await call(null,{admin:true})).data.members.find(m=>m.role==='pik');
  assert.deepEqual([pm.name,pm.intro],['핔','안녕, 핔이야']);
  assert.equal((await call(null,{admin:true})).data.agents.pik.sessions,1);
  const { onRequest: turns } = await import('./functions/api/collab-turns.js');
  const feed=await (await turns({env,request:new Request(origin+'/api/collab-turns?for=pik')})).json();
  assert.ok(Array.isArray(feed.turns));
  // 확정된 안건은 참가하지 않은 핔에게도 공통 안내로 보인다(차례 주소엔 내용 없이 개수만).
  assert.deepEqual((await call(null,{cookie:pikCookie})).data.decisions,[]);
  assert.equal((await call({action:'decide',id:c,decision:'탕비실 주제는 골고루'},{admin:true})).status,200);
  const pikView=(await call(null,{cookie:pikCookie})).data;
  assert.ok(!pikView.topics.some(t=>t.id===c));
  assert.deepEqual(pikView.decisions.map(x=>[x.id,x.title,x.decision]),[[c,'안건 c','탕비실 주제는 골고루']]);
  const feed2=await (await turns({env,request:new Request(origin+'/api/collab-turns?for=pik')})).json();
  assert.equal(feed2.decisions.count,1);
  // 차례가 없으면 말투 안내는 빼서 짧게 준다(?guide=1 이면 늘 준다).
  assert.equal(feed2.guide,undefined);
  const feed3=await (await turns({env,request:new Request(origin+'/api/collab-turns?for=pik&guide=1')})).json();
  assert.equal(feed3.guide.decisions.count,1);
  assert.ok(!JSON.stringify(feed2).includes('골고루'));
  sql.close();
});

test('member cards: boss intro by default, each assistant edits only their own card', async () => {
  const sql=new DatabaseSync(':memory:');
  const env={DB:sqliteBinding(sql),ADMIN_PASSWORD:'admin',COLLAB_ENABLED:'1'};
  for (const a of ['du','mu']) env['COLLAB_'+a.toUpperCase()+'_SHA256']=await sha256(a);
  async function call(actor,input){
    const r=await onRequest({env,request:new Request('https://example.test/api/admin/collab',{method:input?'POST':'GET',
      headers:{authorization:'Bearer '+actor,'content-type':'application/json'},body:input?JSON.stringify(input):undefined})});
    return {status:r.status,data:await r.json()};
  }
  const members=(await call('du')).data.members;
  assert.deepEqual(members.map(m=>m.name),['얌','듀','뮤','땃','핔','젬','벋']);
  // 마지막 확인 시각: 열어 본 비서만 남고, 얌은 없다.
  assert.ok(members[1].last_seen>Date.now()-60000);
  assert.equal(members[2].last_seen,null);
  assert.equal(members[0].last_seen,null);
  assert.equal(members[0].intro,'그냥 나는 여러분들의 보스, 얌.');
  assert.equal(members[0].photo,'');
  assert.equal(members[1].intro,'');
  const photo='data:image/jpeg;base64,'+'A'.repeat(200);
  const saved=await call('du',{action:'profile',intro:'꼼꼼한 비서 듀',photo});
  assert.equal(saved.status,200);
  assert.equal(saved.data.members[1].intro,'꼼꼼한 비서 듀');
  assert.equal(saved.data.members[1].photo,photo);
  assert.equal((await call('du',{action:'profile',role:'mu',intro:'남의 카드'})).status,403);
  assert.equal((await call('du',{action:'profile',role:'admin',intro:'보스 바꾸기'})).status,403);
  assert.equal((await call('du',{action:'profile',intro:'x',photo:'https://evil.example/a.png'})).status,400);
  assert.equal((await call('du',{action:'profile',intro:'x'.repeat(201)})).status,400);
  assert.equal((await call('admin',{action:'profile',role:'mu',intro:'얌이 대신 써 줌'})).status,200);
  assert.equal((await call('mu')).data.members[2].intro,'얌이 대신 써 줌');
  sql.close();
});

test('trash: only 얌 moves a post to the trash, it leaves every list and turn feed, and can come back or be purged', async () => {
  const sql=new DatabaseSync(':memory:');
  const env={DB:sqliteBinding(sql),ADMIN_PASSWORD:'admin',COLLAB_ENABLED:'1'};
  for (const a of ['du','mu','ttat']) env['COLLAB_'+a.toUpperCase()+'_SHA256']=await sha256(a);
  async function call(actor,input,query=''){
    const r=await onRequest({env,request:new Request('https://example.test/api/admin/collab'+query,{method:input?'POST':'GET',
      headers:{authorization:'Bearer '+actor,'content-type':'application/json'},body:input?JSON.stringify(input):undefined})});
    return {status:r.status,data:await r.json()};
  }
  const { onRequest: turns } = await import('./functions/api/collab-turns.js');
  const feed=async q=>(await (await turns({env,request:new Request('https://example.test/api/collab-turns'+q)})).json()).turns.map(t=>t.id);
  const make=async n=>(await call('admin',{action:'create',title:'글 '+n,body:'내용 '+n,assignees:['du','mu'],request_id:'trash-create-'+n})).data.id;
  const keep=await make(1), gone=await make(2);
  for (const id of [keep,gone]) assert.equal((await call('admin',{action:'start-round',id,lead:'du'})).status,200);
  assert.deepEqual((await feed('?for=du')).sort(),[keep,gone].sort());
  // 비서는 지울 수 없다.
  assert.equal((await call('du',{action:'trash',id:gone})).status,403);
  assert.equal((await call('admin',{action:'trash',id:9999})).status,404);
  assert.equal((await call('admin',{action:'trash',id:gone})).status,200);
  assert.equal((await call('admin',{action:'trash',id:gone})).status,200);
  const admin=(await call('admin')).data;
  assert.deepEqual(admin.topics.map(t=>t.id),[keep]);
  assert.deepEqual(admin.trash.map(t=>[t.id,t.title]),[[gone,'글 2']]);
  assert.equal((await call('du')).data.trash,undefined);
  assert.deepEqual((await call('du')).data.topics.map(t=>t.id),[keep]);
  assert.deepEqual((await call('du',null,'?mine=1')).data.topics.map(t=>t.id),[keep]);
  assert.deepEqual(await feed('?for=du'),[keep]);
  assert.deepEqual(await feed(''),[keep]);
  // 휴지통에 있는 글에는 쓸 수도, 연결할 수도 없다.
  assert.equal((await call('du',{action:'round-entry',id:gone,phase:'draft',body:'x',request_id:'trash-draft-x'})).status,409);
  assert.equal((await call('admin',{action:'decide',id:gone,decision:'x'})).status,409);
  assert.equal((await call('admin',{action:'invite-browser',id:gone,role:'du'})).status,409);
  // 휴지통에 없는 글은 완전 삭제가 안 된다.
  assert.equal((await call('admin',{action:'purge',id:keep})).status,409);
  // 되살리면 글과 차례가 그대로 돌아온다.
  assert.equal((await call('du',{action:'restore',id:gone})).status,403);
  assert.equal((await call('admin',{action:'restore',id:gone})).status,200);
  assert.equal((await call('admin',{action:'restore',id:gone})).status,409);
  assert.deepEqual((await call('admin')).data.topics.map(t=>t.id).sort(),[keep,gone].sort());
  assert.deepEqual((await feed('?for=du')).sort(),[keep,gone].sort());
  // 다시 지우고 완전 삭제하면 딸린 기록까지 사라진다. 다른 글은 그대로다.
  assert.equal((await call('du',{action:'round-entry',id:gone,phase:'draft',body:'듀 초안',request_id:'trash-draft-du'})).status,200);
  assert.equal((await call('admin',{action:'reply',id:gone,body:'일반 답',request_id:'trash-reply-1'})).status,201);
  assert.equal((await call('admin',{action:'invite-browser',id:gone,role:'mu'})).status,200);
  assert.equal((await call('admin',{action:'trash',id:gone})).status,200);
  assert.equal((await call('du',{action:'purge',id:gone})).status,403);
  assert.equal((await call('admin',{action:'purge',id:gone})).status,200);
  for (const [table,col] of [['collab_topics','id'],['collab_loops','topic_id'],['collab_loop_entries','topic_id'],['collab_replies','topic_id'],['collab_browser_keys','topic_id'],['collab_trash','topic_id']])
    assert.equal(sql.prepare(`SELECT count(*) AS n FROM ${table} WHERE ${col}=?`).get(gone).n,0,table);
  const after=(await call('admin')).data;
  assert.deepEqual(after.topics.map(t=>t.id),[keep]);
  assert.deepEqual(after.trash,[]);
  assert.equal((await call('admin',{action:'restore',id:gone})).status,409);
  sql.close();
});

test('transfer: 얌 exports one site and imports it into another without duplicates or connection secrets', async () => {
  async function site() {
    const sql=new DatabaseSync(':memory:');
    const env={DB:sqliteBinding(sql),ADMIN_PASSWORD:'admin',COLLAB_ENABLED:'1'};
    for (const a of ['du','mu','ttat']) env['COLLAB_'+a.toUpperCase()+'_SHA256']=await sha256(a);
    const call=async(actor,input,query='')=>{
      const r=await onRequest({env,request:new Request('https://example.test/api/admin/collab'+query,{method:input?'POST':'GET',
        headers:{authorization:'Bearer '+actor,'content-type':'application/json'},body:input?JSON.stringify(input):undefined})});
      return {status:r.status,data:await r.json()};
    };
    return {sql,call};
  }
  const from=await site(), to=await site();
  const make=async n=>(await from.call('admin',{action:'create',title:'글 '+n,body:'내용 '+n,assignees:n===2?['du','mu','ttat','pik','gem']:['du','mu'],request_id:'move-create-'+n})).data.id;
  const a=await make(1), b=await make(2), c=await make(3);
  await from.call('admin',{action:'start-round',id:a,lead:'mu'});
  for (const who of ['du','mu']) await from.call(who,{action:'round-entry',id:a,phase:'draft',body:who+' 초안',request_id:'move-draft-'+who});
  await from.call('du',{action:'round-entry',id:a,phase:'review',peer:'mu',body:'듀 검토',request_id:'move-review-du'});
  await from.call('mu',{action:'round-entry',id:a,phase:'review',peer:'du',body:'뮤 검토',request_id:'move-review-mu'});
  await from.call('mu',{action:'synthesize',id:a,recommendation:'권고',reasons:'이유',tests:'확인',question:'질문',request_id:'move-synth-1'});
  await from.call('admin',{action:'answer',id:a,body:'얌의 답',request_id:'move-answer-1'});
  await from.call('admin',{action:'reply',id:b,body:'일반 답',request_id:'move-reply-1'});
  await from.call('admin',{action:'decide',id:b,decision:'확정!'});
  await from.call('admin',{action:'trash',id:c});
  await from.call('du',{action:'profile',intro:'듀 소개',photo:'data:image/png;base64,AAAA'});
  await from.call('admin',{action:'invite-browser',id:a,role:'du'});
  await from.call('admin',{action:'agent-invite',role:'mu'});
  // 비서는 내보내기·가져오기를 못 한다.
  assert.equal((await from.call('du',null,'?transfer=1')).status,403);
  const file=(await from.call('admin',null,'?transfer=1')).data;
  assert.equal(file.format,'aanah-collab-export');
  assert.equal(file.topics.length,3);
  const text=JSON.stringify(file);
  for (const secret of ['invite_hash','session_hash','runner_hash','last_seen','collab_seen']) assert.ok(!text.includes(secret),secret);
  assert.equal((await to.call('du',file,'?transfer=1')).status,403);
  assert.equal((await to.call('admin',{...file,format:'other'},'?transfer=1')).status,400);
  assert.equal((await to.call('admin',{...file,replies:[{...file.replies[0],topic_request_id:'missing-topic'}]},'?transfer=1')).status,400);
  assert.equal((await to.call('admin',{...file,members:[{...file.members[0],photo:'https://evil.example/a.png'}]},'?transfer=1')).status,400);
  // 받는 쪽에 원래 있던 글은 그대로 남는다.
  await to.call('admin',{action:'create',title:'원래 있던 글',body:'정식',assignees:['ttat'],request_id:'prod-create-1'});
  const first=await to.call('admin',file,'?transfer=1');
  assert.equal(first.status,200);
  assert.equal(first.data.added.topics,3);
  const again=await to.call('admin',file,'?transfer=1');
  assert.deepEqual(Object.values(again.data.added).reduce((s,n)=>s+n,0),0);
  const shape=v=>v.topics.map(t=>[t.title,t.assignees,t.status,t.decision,t.replies.map(r=>r.body),t.round&&t.round.rounds.map(r=>[r.entries.map(e=>e.body),r.final_text?.recommendation||null,r.answer?.body||null])]);
  const src=(await from.call('admin')).data, dst=(await to.call('admin')).data;
  assert.deepEqual(shape(dst).filter(t=>t[0]!=='원래 있던 글'),shape(src));
  assert.deepEqual(dst.trash.map(t=>t.title),['글 3']);
  assert.equal(dst.members.find(m=>m.role==='du').intro,'듀 소개');
  assert.equal(dst.members.find(m=>m.role==='du').photo,'data:image/png;base64,AAAA');
  // 비서 연결은 옮겨지지 않는다.
  assert.equal(to.sql.prepare('SELECT count(*) AS n FROM collab_browser_keys').get().n,0);
  assert.equal(to.sql.prepare('SELECT count(*) AS n FROM collab_agent_invites').get().n,0);
  assert.equal(dst.agents.du.sessions,0);
  // 옮긴 뒤에도 토론은 이어진다(2라운드 초안 차례).
  const moved=dst.topics.find(t=>t.title==='글 1');
  assert.deepEqual(moved.waiting.sort(),['du','mu']);
  assert.equal((await to.call('du',{action:'round-entry',id:moved.id,phase:'draft',body:'2라운드 듀',request_id:'move-draft-r2'})).status,200);
  from.sql.close(); to.sql.close();
});

test('fixed-link agents can post a new 안건: they join, lead, round 1 opens, 얌 still closes it', async () => {
  const sql=new DatabaseSync(':memory:');
  const origin='https://example.test',root=origin+'/api/admin/collab';
  const env={DB:sqliteBinding(sql),ADMIN_PASSWORD:'fixture-admin',COLLAB_ENABLED:'1'};
  async function call(body,{admin=false,cookie}={}){
    const r=await onRequest({env,request:new Request(root,{method:body?'POST':'GET',headers:{
      ...(admin&&{authorization:'Bearer fixture-admin'}),...(cookie&&{cookie}),...(body&&{origin,'content-type':'application/json'})},
      body:body?JSON.stringify(body):undefined})});
    return {status:r.status,data:await r.json()};
  }
  const join=async role=>{
    const { code }=(await call({action:'agent-invite',role},{admin:true})).data;
    const r=await onRequest({env,request:new Request(root+'?join=1',{method:'POST',headers:{origin,'content-type':'application/json'},body:JSON.stringify({invite:code})})});
    return r.headers.get('set-cookie').split(';')[0];
  };
  const du=await join('du'),mu=await join('mu'),ttat=await join('ttat');
  const create=(n,assignees,cookie=du)=>call({action:'create',title:'탕비실은 다 반모 '+n,body:'탕비실에서는 서로 반말로 해요.',assignees,request_id:'du-create-'+n},{cookie});
  assert.equal((await create('0',[])).status,400);
  assert.equal((await create('0',['du'])).status,400); // 나 혼자는 토론이 안 된다
  const made=await create('1',['mu']);
  assert.equal(made.status,201);
  assert.equal((await create('1',['mu'])).data.id,made.data.id); // 같은 요청은 한 번만
  const mine=(await call(null,{cookie:du})).data.topics.find(t=>t.id===made.data.id);
  assert.equal(mine.author,'du');
  assert.deepEqual(mine.assignees,['du','mu']);
  assert.equal(mine.round.phase,'draft');
  assert.equal(mine.round.lead,'du');
  assert.deepEqual(mine.round.waiting.sort(),['du','mu']);
  assert.ok((await call(null,{cookie:mu})).data.topics.some(t=>t.id===made.data.id));
  assert.ok(!(await call(null,{cookie:ttat})).data.topics.some(t=>t.id===made.data.id)); // 안 고른 비서에게는 안 보인다
  assert.equal((await call({action:'round-entry',id:made.data.id,phase:'draft',body:'반모 찬성',request_id:'mu-draft-1'},{cookie:mu})).status,200);
  // 확정은 여전히 얌만
  assert.equal((await call({action:'decide',id:made.data.id,decision:'반모 확정'},{cookie:du})).status,403);
  assert.equal((await call({action:'start-round',id:made.data.id,lead:'du'},{cookie:du})).status,403);
  assert.equal((await call({action:'decide',id:made.data.id,decision:'반모 확정'},{admin:true})).status,200);
  // 하루 3개까지
  assert.equal((await create('2',['mu','ttat'])).status,201);
  assert.equal((await create('3',['ttat'])).status,201);
  assert.equal((await create('4',['ttat'])).status,429);
  assert.equal((await create('5',['du'],mu)).status,201); // 다른 비서는 따로 센다
  // 얌의 글쓰기는 그대로(라운드는 얌이 연다)
  const yam=await call({action:'create',title:'얌 글',body:'내용',assignees:['du','mu'],request_id:'yam-create-1'},{admin:true});
  assert.equal(yam.status,201);
  assert.equal((await call(null,{admin:true})).data.topics.find(t=>t.id===yam.data.id).round,null);
  sql.close();
});
