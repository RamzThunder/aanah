// 사무실(카톡형 단톡방) 테스트: 호출, 한 번만 답하기, 끼어들기 막기, 같이 검토 → 결론, 읽을 맥락, 차례 주소.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { onRequest } from './functions/api/admin/collab.js';
import { onRequest as turnsRequest } from './functions/api/collab-turns.js';
import { sha256 } from './functions/api/_lib.js';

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

test('사무실: @로 부른 비서만 한 번 답하고, 끼어들기는 막는다', async () => {
  const { hit, turns } = await setup();
  // 아무도 안 부른 말
  let [status, body] = await hit(ADMIN, { action: 'send', body: '오늘 점심 뭐 먹지' });
  assert.equal(status, 201); assert.deepEqual(body.called, []);
  // 비서는 먼저 말을 걸 수 없다
  [status, body] = await hit('fixture-du', { action: 'send', body: '저요!' });
  assert.equal(status, 403);
  // @듀, @mu 부름 → 호출 둘
  [status, body] = await hit(ADMIN, { action: 'send', body: '@듀 @mu 이 공문 마감 확인해 줄래요?' });
  assert.equal(status, 201); assert.deepEqual(body.called.sort(), ['du', 'mu']);
  const callMsg = body.id;
  let [, list] = await hit('fixture-du');
  assert.equal(list.messages.length, 2);
  assert.equal(list.mine.length, 1);
  const duCall = list.mine[0].id;
  const statusLine = list.messages.at(-1).calls.map(c => c.role + ':' + c.status).sort();
  assert.deepEqual(statusLine, ['du:waiting', 'mu:waiting']);
  assert.equal((await turns('du')).length, 1);
  assert.match((await turns('du'))[0].text, /사무실 · 얌이 @로 부름 · 듀 답 차례/);
  // 안 불린 땃은 답할 호출이 없다
  [, list] = await hit('fixture-ttat');
  assert.equal(list.mine.length, 0);
  [status] = await hit('fixture-ttat', { action: 'answer', call_id: duCall, body: '제가 할게요' });
  assert.equal(status, 403);
  // 듀가 답한다. 같은 요청을 다시 보내면 같은 결과, 다른 요청으로 또 답하면 막는다.
  const answer = { action: 'answer', call_id: duCall, body: '금요일 5시 마감이에요.', request_id: 'answer-du-1', read_upto: callMsg };
  [status, body] = await hit('fixture-du', answer);
  assert.equal(status, 201); assert.equal(body.kind, 'answer');
  const answerId = body.id;
  [status, body] = await hit('fixture-du', answer);
  assert.equal(status, 201); assert.equal(body.id, answerId); assert.equal(body.replay, true);
  [status, body] = await hit('fixture-du', { action: 'answer', call_id: duCall, body: '한 번 더' });
  assert.equal(status, 409);
  [, list] = await hit(ADMIN);
  const last = list.messages.at(-1);
  assert.equal(last.kind, 'answer'); assert.equal(last.quote.id, callMsg); assert.equal(last.quote.author, 'admin');
  assert.deepEqual(list.messages.find(m => m.id === callMsg).calls.map(c => c.role + ':' + c.status).sort(), ['du:done', 'mu:waiting']);
  assert.equal((await turns('du')).length, 0);
  assert.equal((await turns()).length, 1);
  // 마지막 확인 시각(collab_seen)이 같이 온다
  assert.ok(list.seen.du > 0);
});

test('같이 검토: 담당이 2명까지 부탁 → 검토 따로 → 결론이 담당 호출과 남은 검토를 닫는다', async () => {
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
  assert.equal((await turns('du'))[0].phase, 'reviewing');
  // 뮤 검토: 맥락 받기 → 답하기. 검토자는 또 검토를 부탁할 수 없다.
  const [, ctx] = await hit('fixture-mu', null, '&call=' + muTurn.id);
  assert.equal(ctx.answer_kind, 'review');
  assert.equal(ctx.message.kind, 'review-ask');
  assert.equal(ctx.quoted.id, callMsg);
  assert.equal((await hit('fixture-mu', { action: 'review', call_id: muTurn.id, reviewers: ['gem'], body: '나도' }))[0], 409);
  [status, body] = await hit('fixture-mu', { action: 'answer', call_id: muTurn.id, body: '배경 설명 맞아요. 연도만 고치면 돼요.', read_upto: ctx.read_upto });
  assert.equal(status, 201); assert.equal(body.kind, 'review');
  // 다른 비서의 호출 맥락은 못 본다
  assert.equal((await hit('fixture-ttat', null, '&call=' + muTurn.id))[0], 404);
  // 담당 결론: 땃은 아직이지만 결론을 쓰면 땃 호출도 닫힌다
  const [, leadCtx] = await hit('fixture-du', null, '&call=' + lead);
  assert.equal(leadCtx.answer_kind, 'conclusion');
  assert.equal(leadCtx.review_answers.length, 1);
  [status, body] = await hit('fixture-du', { action: 'answer', call_id: lead, body: '결론: 연도만 고쳐서 쓰면 돼요.' });
  assert.equal(status, 201); assert.equal(body.kind, 'conclusion');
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
  const { hit } = await setup();
  for (let i = 1; i <= 14; i++) await hit(ADMIN, { action: 'send', body: '혼잣말 ' + i });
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
