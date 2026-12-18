// 사무실(카톡형 단톡방) 테스트: 호출, 한 번만 답하기, 끼어들기 막기, 같이 검토 → 결론, 읽을 맥락, 차례 주소.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { onRequest } from './functions/api/admin/collab.js';
import { onRequest as turnsRequest } from './functions/api/collab-turns.js';
import { sha256 } from './functions/api/_lib.js';
import { AGENTS } from './collab-roster.mjs';
import { officeSchema } from './functions/api/_office.js';

function sqliteBinding(sqlite) {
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
    try { const result = []; for (const s of stmts) result.push(await s.run()); sqlite.exec('COMMIT'); return result; }
    catch (error) { sqlite.exec('ROLLBACK'); throw error; }
  } };
}

async function setup() {
  const sql = new DatabaseSync(':memory:');
  const env = { DB: sqliteBinding(sql), ADMIN_PASSWORD: 'fixture-admin', COLLAB_ENABLED: '1',
    COLLAB_DU_SHA256: await sha256('fixture-du'), COLLAB_MU_SHA256: await sha256('fixture-mu'), COLLAB_TTAT_SHA256: await sha256('fixture-ttat'),
    COLLAB_PIK_SHA256: await sha256('fixture-pik'), COLLAB_GEM_SHA256: await sha256('fixture-gem') };
  let n = 0;
  const hit = async (token, input, query = '') => {
    const request = new Request('https://aanah.fyi/api/admin/collab?office=1' + query, {
      method: input ? 'POST' : 'GET',
      headers: { authorization: 'Bearer ' + token, ...(input && { 'content-type': 'application/json' }) },
      body: input ? JSON.stringify({ request_id: 'request-' + (++n), ...input }) : undefined,
    });
    const res = await onRequest({ request, env });
    return [res.status, await res.json()];
  };
  const turns = async who => (await (await turnsRequest({ request: new Request('https://aanah.fyi/api/collab-turns' + (who ? '?for=' + who : '')), env })).json()).turns.filter(t => t.kind === 'office');
  return { env, hit, turns, sql };
}
const ADMIN = 'fixture-admin';

test('사무실: 대표님의 @ 없는 새 글은 모두를 부르고, 재전송해도 호출이 한 번만 생긴다', async () => {
  const { hit, turns } = await setup();
  const request = { action: 'send', body: '오늘 점심 뭐 먹지', request_id: 'broadcast-1' };
  const [status, body] = await hit(ADMIN, request);
  assert.equal(status, 201);
  assert.deepEqual(body.called, AGENTS);
  assert.equal(body.group, body.id);
  const [, replay] = await hit(ADMIN, request);
  assert.equal(replay.id, body.id);
  assert.equal(replay.replay, true);
  for (const agent of AGENTS) {
    const [turn, ...rest] = await turns(agent);
    assert.equal(rest.length, 0);
    assert.equal(turn.group, body.group);
    assert.equal(turn.phase, 'call');
    assert.match(turn.text, /모두를 부름/);
  }
  const [, list] = await hit(ADMIN);
  assert.equal(list.messages.length, 1);
  assert.deepEqual(list.messages[0].calls.map(c => c.role).sort(), [...AGENTS].sort());
});

test('사무실: 닫힌 대화 인용만으로는 모두를 부르지 않는다', async () => {
  const { hit, turns } = await setup();
  const [, original] = await hit(ADMIN, { action: 'send', body: '@듀 다녀오세요' });
  assert.equal((await hit(ADMIN, { action: 'close', group_id: original.group }))[0], 200);
  const [status, reply] = await hit(ADMIN, { action: 'send', body: '지난 이야기', quote_id: original.id });
  assert.equal(status, 201);
  assert.deepEqual(reply.called, []);
  assert.equal(reply.group, null);
  assert.deepEqual(await turns(), []);
});

test('사무실: 부른 비서만 답하고, 열려 있는 동안 여러 번 주고받는다', async () => {
  const { hit, turns } = await setup();
  // 비서는 아무도 안 부르는 말을 먼저 꺼낼 수 없다
  let [status, body] = await hit('fixture-du', { action: 'send', body: '저요!' });
  assert.equal(status, 403);
  // @듀, @mu 부름 → 한 대화에 호출 둘
  [status, body] = await hit(ADMIN, { action: 'send', body: '@듀 @mu 이 공문 마감 확인해 줄래요?' });
  assert.equal(status, 201); assert.deepEqual(body.called.sort(), ['du', 'mu']);
  const callMsg = body.id;
  assert.equal(body.group, callMsg);
  let [, list] = await hit('fixture-du');
  assert.equal(list.messages.length, 1);
  assert.equal(list.mine.length, 1);
  assert.equal(list.mine[0].turn, true);
  const duCall = list.mine[0].id;
  const root = list.messages.at(-1);
  assert.deepEqual(root.calls.map(c => c.role + ':' + c.status).sort(), ['du:waiting', 'mu:waiting']);
  assert.equal(root.group.status, 'open'); assert.equal(root.group.replies, 0); assert.equal(root.group.max_replies, 12);
  assert.equal((await turns('du')).length, 1);
  assert.match((await turns('du'))[0].text, /사무실 · 얌이 @로 부름 · 듀 답 차례/);
  // 안 불린 땃은 답할 호출이 없다
  [, list] = await hit('fixture-ttat');
  assert.equal(list.mine.length, 0);
  [status] = await hit('fixture-ttat', { action: 'answer', call_id: duCall, body: '제가 할게요' });
  assert.equal(status, 403);
  [status] = await hit('fixture-ttat', { action: 'answer', group_id: callMsg, body: '제가 할게요' });
  assert.equal(status, 403);
  // 듀가 답한다. 같은 요청을 다시 보내면 같은 결과.
  const answer = { action: 'answer', call_id: duCall, body: '금요일 5시 마감이에요.', request_id: 'answer-du-1', read_upto: callMsg };
  [status, body] = await hit('fixture-du', answer);
  assert.equal(status, 201); assert.equal(body.kind, 'answer'); assert.equal(body.replies, 1);
  const answerId = body.id;
  [status, body] = await hit('fixture-du', answer);
  assert.equal(status, 201); assert.equal(body.id, answerId); assert.equal(body.replay, true);
  [, list] = await hit(ADMIN);
  let last = list.messages.at(-1);
  assert.equal(last.kind, 'answer'); assert.equal(last.quote.id, callMsg); assert.equal(last.group_id, callMsg);
  // 답한 뒤에도 호출은 열려 있다(대화 중)
  assert.deepEqual(list.messages.find(m => m.id === callMsg).calls.map(c => c.role + ':' + c.status + ':' + !!c.answer_id).sort(), ['du:waiting:true', 'mu:waiting:false']);
  // 듀는 이제 차례가 아니다(나를 향한 새 말이 없음), 뮤는 아직 첫 답 차례
  assert.equal((await turns('du')).length, 0);
  assert.equal((await turns('mu'))[0].phase, 'call');
  // 뮤가 답하면서 듀를 부르면 듀 차례가 다시 생긴다
  [status, body] = await hit('fixture-mu', { action: 'answer', group_id: callMsg, body: '@듀 금요일 5시 맞는데, 제출처도 확인했어요?' });
  assert.equal(status, 201);
  const duTurn = (await turns('du'))[0];
  assert.equal(duTurn.phase, 'reply'); assert.equal(duTurn.id, duCall);
  assert.match(duTurn.text, /뮤가 답함 · 듀 이어서 답할 차례 \(2\/12\)/);
  // 듀가 한 번 더 답한다(예전엔 막혔다)
  [status, body] = await hit('fixture-du', { action: 'answer', call_id: duCall, body: '네, 교무실로 내면 돼요.' });
  assert.equal(status, 201);
  [, list] = await hit(ADMIN);
  last = list.messages.at(-1);
  assert.equal(last.quote.author, 'mu', '인용을 안 고르면 대화에서 남이 한 마지막 말에 답한다');
  assert.equal((await turns('du')).length, 0);
  // 같은 비서가 잇따라 두 번까지만
  [status] = await hit('fixture-du', { action: 'answer', call_id: duCall, body: '덧붙이면' });
  assert.equal(status, 201);
  [status, body] = await hit('fixture-du', { action: 'answer', call_id: duCall, body: '또 덧붙이면' });
  assert.equal(status, 409); assert.match(body.error, /잇따라/);
  // 마지막 확인 시각(collab_seen)이 같이 온다
  assert.ok(list.seen.du > 0);
  // 대표님이 닫으면 더는 못 쓴다
  [status, body] = await hit(ADMIN, { action: 'close', group_id: callMsg });
  assert.equal(status, 200); assert.equal(body.closed, true);
  [status] = await hit('fixture-mu', { action: 'answer', group_id: callMsg, body: '늦었다' });
  assert.equal(status, 409);
  [, list] = await hit(ADMIN);
  const closed = list.messages.find(m => m.id === callMsg);
  assert.equal(closed.group.status, 'closed'); assert.equal(closed.group.closed_by, 'admin');
  assert.deepEqual(closed.calls.map(c => c.role + ':' + c.status).sort(), ['du:done', 'mu:done']);
  assert.equal((await turns()).length, 0);
});

test('비서가 거는 호출: 대표님 확인 한 줄이 있어야 하고, 건 비서·대표님이 닫는다', async () => {
  const { hit, turns } = await setup();
  // 확인 없이·나만·4명은 안 된다
  assert.equal((await hit('fixture-du', { action: 'send', body: '@뮤 같이 봐 주세요' }))[0], 400);
  assert.equal((await hit('fixture-du', { action: 'send', body: '@듀 혼자', approval: '대표님 확인' }))[0], 403);
  assert.equal((await hit('fixture-du', { action: 'send', body: '@뮤 @땃 @핔 @젬 다 같이', approval: '대표님 확인' }))[0], 400);
  assert.equal((await hit('fixture-du', { action: 'send', body: '@뮤 같이', approval: '두 줄\n확인' }))[0], 400);
  let [status, body] = await hit('fixture-du', { action: 'send', body: '@뮤 대표님이 시키신 학습지 연도 같이 확인해 주세요', approval: '12/17 20:10 듀 채팅에서 대표님 확인: 뮤랑 같이 봐' });
  assert.equal(status, 201); assert.deepEqual(body.called, ['mu']);
  const g = body.group;
  // 뮤 차례: 듀가 부름(대표님 확인)
  const muTurn = (await turns('mu'))[0];
  assert.equal(muTurn.phase, 'call');
  assert.match(muTurn.text, /듀가 @로 부름\(대표님 확인\) · 뮤 답 차례/);
  // 대표님 화면엔 누가 누구를 무슨 확인으로 불렀는지 보인다
  let [, list] = await hit(ADMIN);
  const root = list.messages.at(-1);
  assert.equal(root.author, 'du');
  assert.equal(root.group.caller, 'du'); assert.match(root.group.approval, /대표님 확인/);
  assert.deepEqual(root.calls.map(c => c.role + ':' + c.caller), ['mu:du']);
  // 듀 화면: 내가 건 호출(차례 아님)
  [, list] = await hit('fixture-du');
  assert.deepEqual(list.mine.map(x => [x.kind, x.group, x.turn]), [['caller', g, false]]);
  // 뮤가 답하면 건 비서(듀) 차례
  await hit('fixture-mu', { action: 'answer', group_id: g, body: '1930년대가 맞아요.' });
  const duTurn = (await turns('du'))[0];
  assert.equal(duTurn.phase, 'reply'); assert.equal(duTurn.id, 'g' + g); assert.equal(duTurn.group, g);
  // 대화 맥락(내가 건 호출은 &group=)
  const [st, ctx] = await hit('fixture-du', null, '&group=' + g);
  assert.equal(st, 200);
  assert.equal(ctx.group.caller, 'du'); assert.equal(ctx.thread.length, 1); assert.equal(ctx.me.kind, 'caller'); assert.equal(ctx.can_close, true);
  assert.equal((await hit('fixture-ttat', null, '&group=' + g))[0], 404);
  // 듀가 이어서 말하고, 마무리로 닫는다
  [status, body] = await hit('fixture-du', { action: 'answer', group_id: g, body: '고마워요, 그대로 반영할게요.', final: true });
  assert.equal(status, 201); assert.equal(body.closed, true);
  assert.equal((await turns()).length, 0);
  // 남이 건 호출은 비서가 닫을 수 없다
  [, body] = await hit('fixture-du', { action: 'send', body: '@땃 하나 더', approval: '대표님 확인 12/17' });
  assert.equal((await hit('fixture-ttat', { action: 'close', group_id: body.group }))[0], 403);
  assert.equal((await hit('fixture-du', { action: 'close', group_id: body.group }))[0], 200);
});

test('비서 호출은 하루 10번, 답은 한 호출에 12개까지, 다 차면 닫힌다', async () => {
  const { hit } = await setup();
  for (let i = 0; i < 10; i++) assert.equal((await hit('fixture-du', { action: 'send', body: '@뮤 일 ' + i, approval: '대표님 확인' }))[0], 201);
  const [status, body] = await hit('fixture-du', { action: 'send', body: '@뮤 하나 더', approval: '대표님 확인' });
  assert.equal(status, 429); assert.match(body.error, /10번/);
  // 뮤가 건 호출로 답 12개 채우기(뮤·땃 번갈아)
  const [, made] = await hit('fixture-mu', { action: 'send', body: '@땃 길게 얘기해요', approval: '대표님 확인' });
  for (let i = 0; i < 12; i++) {
    const [s] = await hit(i % 2 ? 'fixture-mu' : 'fixture-ttat', { action: 'answer', group_id: made.group, body: '말 ' + i });
    assert.equal(s, 201, 'reply ' + i);
  }
  const [s2, b2] = await hit('fixture-ttat', { action: 'answer', group_id: made.group, body: '13번째' });
  assert.equal(s2, 409); assert.match(b2.error, /12개/);
  const [, list] = await hit(ADMIN);
  const root = list.messages.find(m => m.id === made.group);
  assert.equal(root.group.status, 'closed'); assert.equal(root.group.closed_by, 'limit'); assert.equal(root.group.replies, 12);
});

test('대표님이 열린 대화의 말을 인용하면(@ 없이) 그 대화에 들어가고, 인용된 비서 차례가 된다', async () => {
  const { hit, turns } = await setup();
  const [, called] = await hit(ADMIN, { action: 'send', body: '@듀 @뮤 둘이 나눠서 해 줘요' });
  const [, du] = await hit('fixture-du', { action: 'answer', group_id: called.group, body: '저는 앞부분 할게요.' });
  await hit('fixture-mu', { action: 'answer', group_id: called.group, body: '저는 뒷부분요.' });
  assert.equal((await turns('du')).length, 0);
  const [status, body] = await hit(ADMIN, { action: 'send', body: '앞부분은 내일까지 돼요?', quote_id: du.id });
  assert.equal(status, 201); assert.equal(body.group, called.group);
  assert.deepEqual(body.called, []);
  assert.equal((await turns('ttat')).length, 0, '안 불렸던 땃에게 호출을 만들지 않는다');
  assert.equal((await turns('du'))[0].phase, 'reply');
  assert.equal((await turns('mu')).length, 0, '인용하지 않은 뮤는 깨우지 않는다');
});

test('조용한 대화는 하루 뒤 닫히고, 아직 답 못 한 호출은 남는다. 예전 호출도 대화로 옮겨진다', async () => {
  const { hit, turns, sql } = await setup();
  const [, a] = await hit(ADMIN, { action: 'send', body: '@듀 하나' });
  const [, b] = await hit(ADMIN, { action: 'send', body: '@뮤 둘' });
  await hit('fixture-du', { action: 'answer', group_id: a.group, body: '했어요' });
  // 하루 넘게 지난 것처럼
  sql.prepare('UPDATE office_groups SET last_at=last_at-90000000').run();
  assert.deepEqual((await turns()).map(t => t.waiting[0]), ['mu']);
  let [, list] = await hit(ADMIN);
  assert.equal(list.messages.find(m => m.id === a.id).group.closed_by, 'idle');
  assert.equal(list.messages.find(m => m.id === b.id).group.status, 'open');
  // 예전 방식 호출(대화 표 없이 만든 것): 새 코드가 처음 뜰 때 대화로 옮겨진다
  const fresh = await setup();
  fresh.sql.exec(officeSchema[0]); fresh.sql.exec(officeSchema[1]);
  fresh.sql.prepare("INSERT INTO office_messages(created_at,author,body,kind,request_id) VALUES(1,'admin','@땃 옛날 호출','msg','legacy-1')").run();
  const old = fresh.sql.prepare("SELECT id FROM office_messages WHERE request_id='legacy-1'").get().id;
  fresh.sql.prepare("INSERT INTO office_calls(msg_id,role,caller,kind,status,created_at) VALUES(?,'ttat','admin','call','waiting',1)").run(old);
  assert.deepEqual((await fresh.turns('ttat')).map(t => [t.group, t.phase]), [[old, 'call']]);
  const [status] = await fresh.hit('fixture-ttat', { action: 'answer', group_id: old, body: '이제 답해요' });
  assert.equal(status, 201);
});

test('같이 검토: 담당이 2명까지 부탁 → 검토 따로 → 마무리 답이 결론이 되어 남은 검토를 닫는다', async () => {
  const { hit, turns } = await setup();
  let [, body] = await hit(ADMIN, { action: 'send', body: '@듀 학습지 2번 문항 괜찮은지 봐 줘요' });
  const callMsg = body.id;
  let [, list] = await hit('fixture-du');
  const lead = list.mine[0].id;
  // 검토 호출 아닌 사람·나 자신·3명은 안 된다
  assert.equal((await hit('fixture-du', { action: 'review', call_id: lead, reviewers: ['du'], body: '이유' }))[0], 400);
  assert.equal((await hit('fixture-du', { action: 'review', call_id: lead, reviewers: ['mu', 'ttat', 'pik'], body: '이유' }))[0], 400);
  assert.equal((await hit('fixture-du', { action: 'review', call_id: lead, reviewers: ['mu'], body: '' }))[0], 400);
  let status;
  [status, body] = await hit('fixture-du', { action: 'review', call_id: lead, reviewers: ['mu', 'ttat'], body: '문학사 배경 설명이 맞는지 같이 봐 주세요\n둘째 줄은 버린다' });
  assert.equal(status, 201);
  [, list] = await hit(ADMIN);
  const ask = list.messages.at(-1);
  assert.equal(ask.kind, 'review-ask'); assert.equal(ask.body, '@뮤 @땃 같이 검토: 문학사 배경 설명이 맞는지 같이 봐 주세요');
  const leadCall = list.messages.find(m => m.id === callMsg).calls[0];
  assert.deepEqual(leadCall.reviews.map(r => r.role), ['mu', 'ttat']);
  assert.equal(leadCall.status, 'waiting');
  // 두 번째 부탁은 안 된다
  assert.equal((await hit('fixture-du', { action: 'review', call_id: lead, reviewers: ['pik'], body: '하나 더' }))[0], 409);
  const muTurn = (await turns('mu'))[0];
  assert.equal(muTurn.phase, 'review');
  assert.match(muTurn.text, /듀가 같이 검토 부탁 · 뮤 검토 차례/);
  assert.deepEqual((await turns('du')).map(t => t.phase), ['reviewing']);
  // 뮤 검토: 맥락 받기 → 답하기. 검토자는 또 검토를 부탁할 수 없다.
  const [, ctx] = await hit('fixture-mu', null, '&call=' + muTurn.id);
  assert.equal(ctx.answer_kind, 'review');
  assert.equal(ctx.message.kind, 'review-ask');
  assert.equal(ctx.quoted.id, callMsg);
  assert.equal((await hit('fixture-mu', { action: 'review', call_id: muTurn.id, reviewers: ['gem'], body: '나도' }))[0], 409);
  [status, body] = await hit('fixture-mu', { action: 'answer', call_id: muTurn.id, body: '배경 설명 맞아요. 연도만 고치면 돼요.', read_upto: ctx.read_upto });
  assert.equal(status, 201); assert.equal(body.kind, 'review');
  // 검토 답이 와도 담당 호출에 아직 답하지 않았으니 듀 차례는 하나(검토 대화 차례를 따로 만들지 않음)
  assert.deepEqual((await turns('du')).map(t => t.phase), ['reviewing']);
  // 검토자는 검토 호출을 마무리로 닫을 수 없다
  assert.equal((await hit('fixture-mu', { action: 'answer', call_id: muTurn.id, body: '끝', final: true }))[0], 409);
  // 다른 비서의 호출 맥락은 못 본다
  assert.equal((await hit('fixture-ttat', null, '&call=' + muTurn.id))[0], 404);
  // 담당 결론: 땃은 아직이지만 마무리로 보내면 결론이 되고 땃 호출도 닫힌다
  const [, leadCtx] = await hit('fixture-du', null, '&call=' + lead);
  assert.equal(leadCtx.answer_kind, 'conclusion');
  assert.equal(leadCtx.review_answers.length, 1);
  [status, body] = await hit('fixture-du', { action: 'answer', call_id: lead, body: '결론: 연도만 고쳐서 쓰면 돼요.', final: true });
  assert.equal(status, 201); assert.equal(body.kind, 'conclusion'); assert.equal(body.closed, true);
  [, list] = await hit(ADMIN);
  const conclusion = list.messages.at(-1);
  assert.equal(conclusion.kind, 'conclusion');
  assert.deepEqual(conclusion.originals.map(o => o.author), ['mu']);
  const after = list.messages.find(m => m.id === callMsg).calls[0];
  assert.equal(after.status, 'done');
  assert.deepEqual(after.reviews.map(r => r.role + ':' + r.status), ['mu:done', 'ttat:closed']);
  assert.equal((await turns()).length, 0);
  assert.equal((await hit('fixture-ttat', { action: 'answer', call_id: after.reviews[1].id, body: '늦었다' }))[0], 409);
});

test('읽을 맥락: 부른 말 + 앞 10개 + 안 읽은 말, 마지막 읽은 자리는 답한 뒤에만', async () => {
  const { hit, sql } = await setup();
  await hit(ADMIN);
  const oldMessage = sql.prepare("INSERT INTO office_messages(created_at,author,body,kind,request_id) VALUES(1,'admin',?,'msg',?)");
  for (let i = 1; i <= 14; i++) oldMessage.run('혼잣말 ' + i, 'legacy-plain-' + i);
  const [, called] = await hit(ADMIN, { action: 'send', body: '@핔 위 얘기 정리해 줘요', quote_id: 3 });
  let [, list] = await hit('fixture-pik');
  const call = list.mine[0].id;
  let [, ctx] = await hit('fixture-pik', null, '&call=' + call);
  assert.equal(ctx.message.id, called.id);
  assert.equal(ctx.quoted.id, 3);
  assert.equal(ctx.before.length, 10);
  assert.deepEqual(ctx.before.map(m => m.body).slice(0, 2), ['혼잣말 5', '혼잣말 6']);
  // 아직 아무것도 안 읽었으니 앞 10개에 없는 말이 안 읽은 말로 온다
  assert.deepEqual(ctx.unread.map(m => m.body), ['혼잣말 1', '혼잣말 2', '혼잣말 3', '혼잣말 4']);
  assert.equal(ctx.last_read, 0);
  // 맥락을 읽기만 해서는 자리가 안 옮겨진다
  [, ctx] = await hit('fixture-pik', null, '&call=' + call);
  assert.equal(ctx.last_read, 0);
  await hit('fixture-pik', { action: 'answer', call_id: call, body: '정리했어요.', read_upto: 999999 });
  await hit(ADMIN, { action: 'send', body: '고마워요 @핔 하나 더!' });
  [, list] = await hit('fixture-pik');
  [, ctx] = await hit('fixture-pik', null, '&call=' + list.mine[0].id);
  // 없는 번호까지 읽었다고 하지 않는다: 답을 올린 때의 마지막 말까지만
  assert.equal(ctx.last_read, ctx.message.id - 1);
  assert.deepEqual(ctx.unread, []);
  // 인용할 말이 없으면 막는다, 너무 길면 막는다
  assert.equal((await hit(ADMIN, { action: 'send', body: '없는 인용', quote_id: 9999 }))[0], 404);
  assert.equal((await hit(ADMIN, { action: 'send', body: '가'.repeat(2001) }))[0], 400);
});

test('사무실 목록은 60개씩, 더 보기는 before로', async () => {
  const { hit } = await setup();
  for (let i = 1; i <= 65; i++) await hit(ADMIN, { action: 'send', body: '말 ' + i });
  let [, list] = await hit(ADMIN);
  assert.equal(list.messages.length, 60);
  assert.equal(list.messages[0].body, '말 6');
  assert.equal(list.messages.at(-1).body, '말 65');
  assert.ok(list.next_before);
  [, list] = await hit(ADMIN, null, '&before=' + list.next_before);
  assert.deepEqual(list.messages.map(m => m.body), ['말 1', '말 2', '말 3', '말 4', '말 5']);
  assert.equal(list.next_before, null);
});

// D1은 요청 하나에 보낼 수 있는 문장이 정해져 있다(무료 50개, batch 안 문장도 하나씩). PR #19 뒤 표 준비만 45개라 비서실이 통째로 안 열렸다.
test('비서실 열기: 요청 하나가 보내는 문장 수가 D1 한도(50) 안이다', async () => {
  const { env, sql } = await setup();
  let n = 0;
  const raw = env.DB;
  const counted = {
    prepare: (...a) => { const s = raw.prepare(...a); const wrapS = st => ({ bind: (...b) => wrapS(st.bind(...b)), all: () => (n++, st.all()), first: () => (n++, st.first()), run: () => (n++, st.run()), _st: st }); return wrapS(s); },
    batch: stmts => { n += stmts.length; return raw.batch(stmts.map(s => s._st)); },
  };
  const open = async (token, query = '') => {
    n = 0;
    const res = await onRequest({ request: new Request('https://aanah.fyi/api/admin/collab' + query, { headers: { authorization: 'Bearer ' + token } }), env: { ...env, DB: counted } });
    assert.equal(res.status, 200, JSON.stringify(await res.clone().json()));
    return n;
  };
  // 표가 하나도 없는 처음, 그리고 이어지는 요청들: 모두 열리고 한도 안이다. 남은 묶음은 다음 요청들이 이어서 만든다.
  const counts = [];
  for (const q of ['', '?office=1', '?tang=1', '', '?morning=1']) counts.push(await open(ADMIN, q));
  assert.ok(counts.every(c => c <= 50), counts.join(','));
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM schema_versions').get().n, 8);
  // 다 준비된 뒤(다른 워커가 와도): 표 준비는 버전 표 한 번 읽기뿐
  for (const q of ['', '?office=1', '?tang=1']) assert.ok(await open(ADMIN, q) <= 20, q);
});
