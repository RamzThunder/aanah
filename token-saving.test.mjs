// 토큰 절약(2026-12-17 회의실 안건 「비서실 확인 토큰 절약법」) 테스트:
// 차례 주소의 방 구분·우선순위·hash, 회의실 한 안건만 열기, 탕비실 최근 글 5개, 사무실 한 호출만 보기.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { onRequest } from './functions/api/admin/collab.js';
import { onRequest as turnsRequest, ROOMS } from './functions/api/collab-turns.js';
import { sha256 } from './functions/api/_lib.js';
import { focusView, focusQuery, FOCUS_BEFORE, FOCUS_AFTER } from './office-focus.mjs';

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
  const env = { DB: sqliteBinding(sql), ADMIN_PASSWORD: 'fixture-admin', COLLAB_ENABLED: '1' };
  for (const a of ['du', 'mu', 'ttat', 'pik', 'gem']) env['COLLAB_' + a.toUpperCase() + '_SHA256'] = await sha256('fixture-' + a);
  let n = 0;
  const hit = async (token, input, query = '') => {
    const request = new Request('https://aanah.fyi/api/admin/collab' + query, {
      method: input ? 'POST' : 'GET',
      headers: { authorization: 'Bearer ' + token, ...(input && { 'content-type': 'application/json' }) },
      body: input ? JSON.stringify({ request_id: 'request-' + (++n), ...input }) : undefined,
    });
    const res = await onRequest({ request, env });
    return [res.status, await res.json()];
  };
  const feed = async q => {
    const res = await turnsRequest({ request: new Request('https://aanah.fyi/api/collab-turns' + q), env, now: NOON });
    const text = await res.text();
    return { res, text, data: JSON.parse(text) };
  };
  return { sql, hit, feed };
}
const ADMIN = 'fixture-admin';
// 아침자료함 차례는 시각(한국 05:00~09:00)에 따라 생기므로, 이 테스트들은 한낮으로 고정한다.
const NOON = Date.parse('2026-12-18T03:00:00Z');

test('차례 주소: 방·등급·우선순위로 나누고, 바뀐 게 없으면 짧은 신호만 준다', async () => {
  const { sql, hit, feed } = await setup();
  // 아무 차례 없음: 말투 안내 없이 짧게
  let { data } = await feed('?for=du');
  assert.deepEqual(data.turns, []);
  assert.equal(data.guide, undefined);
  assert.deepEqual(data.signals, { 회의실: 0, 사무실: 0, 아침자료함: 0, 탕비실: 0, tang_latest_id: null });
  const empty = data.hash;
  ({ data } = await feed('?for=du&since=' + empty));
  assert.deepEqual(Object.keys(data).sort(), ['count', 'guide_hash', 'hash', 'unchanged']);
  assert.equal(data.unchanged, true);
  // ?guide=1 이면 차례가 없어도 말투 안내를 준다
  assert.ok((await feed('?for=du&guide=1')).data.guide);

  // 탕비실(얌 새 글) → 사무실(@듀) → 회의실(초안) 순서로 생겨도, 회의실이 먼저 온다.
  const [, tangPost] = await hit(ADMIN, { action: 'post', body: '오늘 차 뭐 마셔?' }, '?tang=1');
  const [, office] = await hit(ADMIN, { action: 'send', body: '@듀 이 공문 마감 확인해 줘' }, '?office=1');
  const [, topic] = await hit(ADMIN, { action: 'create', title: '토큰 절약', body: '확인 주소를 가볍게', assignees: ['du', 'mu'] });
  await hit(ADMIN, { action: 'start-round', id: topic.id, lead: 'mu' });

  const full = await feed('?for=du');
  data = full.data;
  assert.equal(full.res.headers.get('cache-control'), 'no-store');
  assert.deepEqual(data.turns.map(t => t.kind), ['board', 'office', 'tang']);
  assert.deepEqual(data.turns.map(t => [t.room, t.grade, t.priority]), [['회의실', '결정', 1], ['사무실', '실행', 2], ['탕비실', '맥락', 3]]);
  assert.deepEqual(data.turns.map(t => t.open), ['/collab-inbox#t=' + topic.id, '/collab-inbox#office=' + data.turns[1].id, '/collab-inbox#tang=' + tangPost.id]);
  assert.equal(data.turns[1].msg_id, office.id);
  assert.deepEqual(data.signals, { 회의실: 1, 사무실: 1, 아침자료함: 0, 탕비실: 1, tang_latest_id: tangPost.id });
  assert.ok(data.guide, '차례가 있으면 말투 안내를 같이 준다');
  assert.notEqual(data.hash, empty);
  assert.equal(data.guide_hash.length, 12);
  // 차례 주소엔 글 내용이 없다
  assert.ok(!full.text.includes('공문 마감') && !full.text.includes('확인 주소를'));

  // 같은 hash로 다시 물으면 본문 없이 unchanged만
  const again = await feed('?for=du&since=' + data.hash);
  assert.equal(again.data.unchanged, true);
  assert.equal(again.data.count, 3);
  assert.ok(again.text.length < full.text.length / 5, `짧아야 한다: ${again.text.length} vs ${full.text.length}`);
  // 차례가 아닌 일반 새 글(비서 글)은 hash를 바꾸지 않는다
  await hit('fixture-mu', { action: 'post', body: '수다' }, '?tang=1');
  assert.equal((await feed('?for=du&since=' + data.hash)).data.unchanged, true);
  // 듀가 초안을 내면 차례가 줄어 hash가 바뀐다
  await hit('fixture-du', { action: 'round-entry', id: topic.id, phase: 'draft', body: '초안' });
  ({ data: again.data } = await feed('?for=du&since=' + data.hash));
  assert.equal(again.data.unchanged, undefined);
  assert.deepEqual(again.data.turns.map(t => t.kind), ['office', 'tang']);
  assert.deepEqual(Object.keys(ROOMS), ['board', 'office', 'morning', 'tang']);
  sql.close();
});

test('회의실: 맡은 안건 하나만, 지난 라운드는 접어서 연다', async () => {
  const { sql, hit } = await setup();
  const [, a] = await hit(ADMIN, { action: 'create', title: '안건 A', body: 'A', assignees: ['du', 'ttat'] });
  const [, b] = await hit(ADMIN, { action: 'create', title: '안건 B', body: 'B', assignees: ['du', 'ttat'] });
  await hit(ADMIN, { action: 'start-round', id: a.id, lead: 'ttat' });
  for (const x of ['du', 'ttat']) await hit('fixture-' + x, { action: 'round-entry', id: a.id, phase: 'draft', body: '1라운드 초안 ' + x });
  await hit('fixture-du', { action: 'round-entry', id: a.id, phase: 'review', peer: 'ttat', body: '1라운드 검토' });
  await hit('fixture-ttat', { action: 'round-entry', id: a.id, phase: 'review', peer: 'du', body: '1라운드 검토' });
  await hit('fixture-ttat', { action: 'synthesize', id: a.id, recommendation: '권고', reasons: '이유', tests: '테스트', question: '질문?' });
  const [st] = await hit(ADMIN, { action: 'answer', id: a.id, body: '좋아요', lead: 'du' });
  assert.equal(st, 200);

  const [, all] = await hit('fixture-du');
  assert.equal(all.topics.length, 2);
  assert.ok('members' in all);
  const [status, one] = await hit('fixture-du', null, '?topic=' + a.id + '&rounds=current');
  assert.equal(status, 200);
  assert.deepEqual(one.topics.map(t => t.id), [a.id]);
  assert.equal(one.folded, true);
  assert.ok(!('members' in one) && !('decisions' in one));
  const rounds = one.topics[0].round.rounds;
  assert.equal(rounds.length, 2);
  assert.deepEqual(rounds[0].entries, []);
  assert.equal(rounds[0].entries_count, 4);
  assert.equal(rounds[0].final_text.recommendation, '권고');
  assert.equal(rounds[0].answer.body, '좋아요');
  // 접지 않으면 지난 라운드 글도 그대로
  const [, open] = await hit('fixture-du', null, '?topic=' + a.id);
  assert.equal(open.topics[0].round.rounds[0].entries.length, 4);
  assert.equal(open.folded, false);
  // 안건 B만, 잘못된 번호는 막는다
  assert.deepEqual((await hit('fixture-du', null, '?topic=' + b.id))[1].topics.map(t => t.id), [b.id]);
  assert.equal((await hit('fixture-du', null, '?topic=abc'))[0], 400);
  sql.close();
});

test('탕비실: 최근 글은 5개까지만, 답글 없이 본다', async () => {
  const { sql, hit } = await setup();
  const ids = [];
  for (let i = 0; i < 7; i++) ids.push((await hit(i % 2 ? 'fixture-mu' : ADMIN, { action: 'post', body: '글 ' + i }, '?tang=1'))[1].id);
  await hit('fixture-du', { action: 'reply', parent_id: ids.at(-1), body: '답글이야' }, '?tang=1');
  const [status, body] = await hit('fixture-du', null, '?tang=1&recent=5');
  assert.equal(status, 200);
  assert.equal(body.recent, true);
  assert.deepEqual(body.posts.map(p => p.id), ids.slice(-5).reverse());
  assert.ok(!JSON.stringify(body).includes('답글이야'));
  assert.equal(body.next_before, null);
  assert.deepEqual((await hit('fixture-du', null, '?tang=1&recent=2'))[1].posts.map(p => p.id), ids.slice(-2).reverse());
  for (const bad of ['6', '0', 'x']) assert.equal((await hit('fixture-du', null, '?tang=1&recent=' + bad))[0], 400);
  sql.close();
});

test('사무실: 부른 말 하나와 앞뒤 몇 마디만 보여 준다', () => {
  const msg = (id, extra = {}) => ({ id, author: 'admin', body: '말 ' + id, created_at: id, ...extra });
  const call = { id: 9, msg_id: 20, role: 'du', status: 'waiting', reviewers: [], reviewed: [] };
  const data = {
    call,
    message: msg(20, { quote_id: 12 }),
    quoted: msg(12),
    before: [10, 11, 13, 14, 15, 16, 17, 18, 19].map(id => msg(id)),
    unread: [21, 22, 23, 24, 25, 26, 27].map(id => msg(id)),
    review_answers: [],
  };
  const view = focusView(data, 'du');
  const ids = view.messages.map(m => m.id);
  assert.deepEqual(ids, [12, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25]);
  assert.equal(ids.filter(id => id < 20 && id !== 12).length, FOCUS_BEFORE);
  assert.equal(ids.filter(id => id > 20).length, FOCUS_AFTER);
  const calling = view.messages.find(m => m.id === 20);
  assert.equal(calling.calls[0].id, 9);
  assert.equal(calling.quote.id, 12);
  assert.deepEqual(view.mine.map(c => c.id), [9]);
  // 남이 받은 호출이거나 이미 답했으면 내 할 일이 아니다
  assert.deepEqual(focusView(data, 'mu').mine, []);
  assert.deepEqual(focusView({ ...data, call: { ...call, status: 'answered' } }, 'du').mine, []);
});

test('사무실: 호출 대화 하나 보기는 그 호출에서 오간 말을 다 보여 주고, 주소 꼬리로 물을 곳을 정한다', () => {
  const msg = (id, extra = {}) => ({ id, author: 'admin', body: '말 ' + id, created_at: id, ...extra });
  const group = { id: 20, caller: 'du', approval: '대표님 확인', status: 'open', replies: 3, max_replies: 12, rows: [{ id: 9, msg_id: 20, role: 'mu', status: 'waiting', answer_id: 22 }] };
  const data = {
    call: null, group, message: msg(20, { author: 'du' }), quoted: null,
    before: [18, 19].map(id => msg(id)),
    thread: [22, 30, 41].map(id => msg(id, { author: id === 30 ? 'du' : 'mu', quote_id: 20 })),
    unread: [21, 22, 23, 24, 25, 26, 27, 30, 41].map(id => msg(id)),
    review_answers: [],
    me: { id: null, group: 20, kind: 'caller', turn: true },
  };
  const view = focusView(data, 'du');
  assert.deepEqual(view.messages.map(m => m.id), [18, 19, 20, 21, 22, 23, 24, 25, 26, 30, 41]);
  const root = view.messages.find(m => m.id === 20);
  assert.equal(root.group.caller, 'du');
  assert.deepEqual(root.calls.map(c => c.role), ['mu']);
  assert.deepEqual(view.messages.filter(m => m.group_id === 20).map(m => m.id), [20, 22, 30, 41]);
  assert.deepEqual(view.mine.map(m => m.kind), ['caller']);
  assert.equal(focusQuery('9'), '&call=9');
  assert.equal(focusQuery('g20'), '&group=20');
});
