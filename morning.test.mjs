// 아침자료함 테스트: 칸마다 자료 넣기·고치기, 핵심 요약 한 번만, 보관과 14일 지우기, 차례 주소(내용 없이 내 몫만).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { onRequest } from './functions/api/admin/collab.js';
import { onRequest as turnsRequest } from './functions/api/collab-turns.js';
import { sha256 } from './functions/api/_lib.js';
import { loadMorning, morningSchema, morningTurns, morningWrite, kstDate, KEEP_DAYS } from './functions/api/_morning.js';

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
  const DB = sqliteBinding(sql);
  const env = { DB, ADMIN_PASSWORD: 'fixture-admin', COLLAB_ENABLED: '1',
    COLLAB_DU_SHA256: await sha256('fixture-du'), COLLAB_MU_SHA256: await sha256('fixture-mu'), COLLAB_TTAT_SHA256: await sha256('fixture-ttat'),
    COLLAB_PIK_SHA256: await sha256('fixture-pik'), COLLAB_GEM_SHA256: await sha256('fixture-gem') };
  await DB.batch(morningSchema.map(s => DB.prepare(s)));
  const hit = async (token, input, query = '') => {
    const request = new Request('https://aanah.fyi/api/admin/collab?morning=1' + query, {
      method: input ? 'POST' : 'GET',
      headers: { authorization: 'Bearer ' + token, ...(input && { 'content-type': 'application/json' }) },
      body: input ? JSON.stringify(input) : undefined,
    });
    const res = await onRequest({ request, env });
    return [res.status, await res.json()];
  };
  const write = async (who, input, at) => { const res = await morningWrite(DB, who, input, at); return [res.status, await res.json()]; };
  const feed = async (q, now) => (await turnsRequest({ request: new Request('https://aanah.fyi/api/collab-turns' + q), env, now })).json();
  return { sql, DB, hit, write, feed };
}
// 한국 시각으로 2026-12-18(금) hh:mm
const at = (hh, mm = 0, day = 18) => Date.UTC(2026, 11, day, hh - 9, mm);

test('비서는 칸마다 자기 자료를 넣고 고치고, 얌은 한 장으로 본다', async () => {
  const { sql, DB, hit, write } = await setup();
  const t = at(5, 50);
  assert.equal(kstDate(t), '2026-12-18');
  let [status, data] = await write('du', { action: 'entry', section: 'class', status: 'changed', body: '3교시 → 5교시로 바뀜', source: '교무 메신저', as_of: '05:40' }, t);
  assert.equal(status, 201);
  [status] = await write('du', { action: 'entry', section: 'class', status: 'ok', body: '바뀐 수업 없음', source: '시간표', as_of: '05:52' }, t + 60e3);
  assert.equal(status, 201, '같은 칸은 다시 쓰면 고쳐진다');
  await write('mu', { action: 'entry', section: 'weather', body: '맑음, 아침 -3도', source: '기상청', as_of: '05:30', notified: true }, t);
  await write('mu', { action: 'entry', section: 'news', status: 'unknown', body: '젬 메모: 확인 못 함', source: '젬 메모 05:45' }, t);
  // 잘못된 값
  assert.equal((await write('du', { action: 'entry', section: 'lunch', body: 'x' }, t))[0], 400);
  assert.equal((await write('du', { action: 'entry', section: 'meal', status: 'good', body: 'x' }, t))[0], 400);
  assert.equal((await write('du', { action: 'entry', section: 'meal', body: '   ' }, t))[0], 400);
  assert.equal((await write('du', { action: 'entry', section: 'meal', body: 'x', date: '2026-12-25' }, t))[0], 400, '어제·오늘·내일만');
  assert.equal((await write('admin', { action: 'entry', section: 'meal', body: 'x' }, t))[0], 403, '자료는 비서가 넣는다');
  // 칸 담당: 수업·점심·한 잔·응원 = 듀, 일정·마감 = 뮤, 날씨·증시·시사 = 핔·뮤·땃 원자료 + 듀 수합
  assert.equal((await write('ttat', { action: 'entry', section: 'class', body: 'x' }, t))[0], 403);
  assert.equal((await write('du', { action: 'entry', section: 'sched', body: 'x' }, t))[0], 403);
  assert.match((await write('mu', { action: 'entry', section: 'cheer', body: 'x' }, t))[1].error, /듀 담당/);
  assert.equal((await write('gem', { action: 'entry', section: 'stock', body: 'x' }, t))[0], 403);

  data = await loadMorning(DB, 'admin', {}, t);
  assert.equal(data.date, '2026-12-18');
  assert.equal(data.weekend, false);
  assert.equal(data.late, false);
  assert.equal(data.entries.length, 3);
  const cls = data.entries.find(e => e.section === 'class');
  assert.deepEqual([cls.author, cls.status, cls.body, cls.as_of], ['du', 'ok', '바뀐 수업 없음', '05:52']);
  assert.equal(data.entries.find(e => e.section === 'weather').notified, true);
  assert.equal(data.day.delete_after, '2027-01-02');
  assert.deepEqual(data.days, [{ date: '2026-12-18', kept: false, summarized: false, entries: 3 }]);
  assert.deepEqual(data.sections.map(s => s.key), ['weather', 'drink', 'class', 'meal', 'sched', 'stock', 'news', 'cheer', 'etc']);
  const sec = Object.fromEntries(data.sections.map(s => [s.key, s]));
  assert.deepEqual(sec.class.writers, ['du']);
  assert.deepEqual(sec.sched.writers, ['mu']);
  assert.deepEqual([sec.weather.writers, sec.weather.gather], [['pik', 'mu', 'ttat', 'du'], 'du']);
  // 06:30이 지나면 빈 칸은 미확인으로 본다
  assert.equal((await loadMorning(DB, 'admin', {}, at(6, 31))).late, true);
  // 내 자료 지우기
  assert.equal((await write('mu', { action: 'clear', section: 'news' }, t))[0], 200);
  assert.equal((await loadMorning(DB, 'du', {}, t)).entries.length, 2);
  // 토요일은 주말
  assert.equal((await loadMorning(DB, 'du', { date: '2026-12-19' }, t)).weekend, true);
  sql.close();
});

test('핵심 요약은 먼저 보낸 비서 한 명만 남고, 보관은 얌만', async () => {
  const { sql, DB, write } = await setup();
  const t = at(6, 40);
  await write('mu', { action: 'entry', section: 'sched', body: '공문 마감 D-1' }, at(5, 30));
  assert.equal((await write('mu', { action: 'summary', body: '오늘 핵심: 맑음, 공문 마감 D-1' }, t))[0], 201);
  assert.equal((await write('mu', { action: 'summary', body: '오늘 핵심(고침): 맑음, 공문 마감 D-1' }, t + 60e3))[0], 201, '같은 비서는 고칠 수 있다');
  const [status, data] = await write('ttat', { action: 'summary', body: '나도 보냄' }, t + 120e3);
  assert.equal(status, 409);
  assert.equal(data.summary_by, 'mu');
  assert.match(data.error, /두 번 보내지/);
  const day = (await loadMorning(DB, 'admin', {}, t)).day;
  assert.equal(day.summary, '오늘 핵심(고침): 맑음, 공문 마감 D-1');
  assert.equal(day.summary_by, 'mu');
  // 보관
  assert.equal((await write('du', { action: 'keep', date: '2026-12-18' }, t))[0], 403);
  assert.equal((await write('admin', { action: 'keep', date: '2026-12-20' }, t))[0], 404);
  assert.equal((await write('admin', { action: 'keep', date: '2026-12-18' }, t))[0], 200);
  const kept = (await loadMorning(DB, 'admin', {}, t)).day;
  assert.equal(kept.kept, true);
  assert.equal(kept.delete_after, null);
  sql.close();
});

test('보관하지 않은 날은 14일이 지나면 지워지고, 보관한 날은 남는다', async () => {
  const { sql, DB, write } = await setup();
  await write('du', { action: 'entry', section: 'weather', body: '18일 자료' }, at(5, 30, 18));
  await write('du', { action: 'entry', section: 'weather', body: '19일 자료' }, at(5, 30, 19));
  await write('admin', { action: 'keep', date: '2026-12-19' }, at(7, 0, 19));
  // 18일 + 14일 = 1월 1일까지는 남는다
  let data = await loadMorning(DB, 'admin', {}, Date.UTC(2027, 0, 1, 3));
  assert.deepEqual(data.days.map(d => d.date), ['2026-12-19', '2026-12-18']);
  // 1월 2일에 열면 18일은 지워지고(보관 안 함), 19일은 남는다(보관)
  data = await loadMorning(DB, 'admin', {}, Date.UTC(2027, 0, 2, 3));
  assert.deepEqual(data.days.map(d => d.date), ['2026-12-19']);
  assert.equal((await loadMorning(DB, 'admin', { date: '2026-12-18' }, Date.UTC(2027, 0, 2, 3))).entries.length, 0);
  assert.equal(KEEP_DAYS, 14);
  sql.close();
});

test('차례 주소에는 칸 담당대로 오늘 내 몫이 비었는지만 나온다', async () => {
  const { sql, DB, write, feed } = await setup();
  const mine = async (q, now) => (await feed(q, now)).turns.filter(t => t.kind === 'morning');
  const pairs = ts => ts.map(t => [t.waiting[0], t.phase]);
  // 한낮엔 차례 없음
  assert.deepEqual(await morningTurns(DB, at(12)), []);
  // 05:10: 듀(수업·점심·한 잔·응원), 뮤(일정·마감), 핔·뮤·땃(날씨·증시·시사 원자료). 젬은 없다.
  let data = await feed('', at(5, 10));
  let turns = data.turns.filter(t => t.kind === 'morning');
  assert.deepEqual(pairs(turns), [['du', 'fill'], ['mu', 'fill'], ['pik', 'raw'], ['mu', 'raw'], ['ttat', 'raw']]);
  assert.deepEqual([turns[0].room, turns[0].grade, turns[0].priority, turns[0].id], ['아침자료함', '실행', 2, '2026-12-18']);
  assert.equal(turns[0].open, '/morning#2026-12-18');
  assert.match(turns[0].text, /오늘 수업·점심·하루를 여는 한 잔·응원 칸 채울 차례/);
  assert.match(turns[1].text, /일정·마감 칸 채울 차례/);
  assert.match(turns[2].text, /날씨·증시·시사 원자료 올릴 차례\(06:00까지\)/);
  assert.equal(data.signals.아침자료함, 5);
  // 듀는 네 칸을 다 채워야 차례가 끝난다
  const before = (await feed('?for=du', at(5, 10))).hash;
  await write('du', { action: 'entry', section: 'class', body: '바뀐 수업 없음' }, at(5, 20));
  assert.match((await mine('?for=du', at(5, 21)))[0].text, /점심·하루를 여는 한 잔·응원 칸/);
  for (const section of ['meal', 'drink', 'cheer']) await write('du', { action: 'entry', section, body: section + ' 자료' }, at(5, 22));
  const after = await feed('?for=du&since=' + before, at(5, 23));
  assert.equal(after.unchanged, undefined);
  assert.deepEqual(after.turns, []);
  assert.equal((await feed('?for=du&since=' + after.hash, at(5, 40))).unchanged, true);
  // 핔이 날씨 원자료 하나를 올리면 핔 원자료 차례는 끝
  await write('pik', { action: 'entry', section: 'weather', body: '맑음, -3도', source: '기상청' }, at(5, 30));
  assert.deepEqual(pairs(await mine('', at(5, 31))), [['mu', 'fill'], ['mu', 'raw'], ['ttat', 'raw']]);
  // 차례 주소엔 자료 내용이 없다
  assert.ok(!JSON.stringify(await feed('', at(5, 31))).includes('바뀐 수업'));
  // 06:05: 원자료 차례는 끝, 듀 수합 차례(날씨·증시·시사)
  turns = await mine('', at(6, 5));
  assert.deepEqual(pairs(turns), [['mu', 'fill'], ['du', 'gather']]);
  assert.match(turns[1].text, /날씨·증시·시사 수합할 차례\(06:30까지\)/);
  await write('du', { action: 'entry', section: 'weather', body: '수합: 맑음' }, at(6, 10));
  assert.match((await mine('?for=du', at(6, 11)))[0].text, /증시·시사 수합할/);
  // 06:20: 뮤는 일정·마감 + 핵심 요약
  assert.deepEqual(pairs(await mine('?for=mu', at(6, 20))), [['mu', 'fill'], ['mu', 'summary']]);
  // 06:35: 칸 채우기·수합은 끝(빈 칸은 미확인), 핵심 요약만
  assert.deepEqual(pairs(await mine('', at(6, 35))), [['mu', 'summary']]);
  await write('mu', { action: 'summary', body: '핵심 요약' }, at(6, 40));
  assert.deepEqual(await mine('', at(6, 41)), []);
  sql.close();
});

test('주소로 열고 쓴다: 고정 연결된 비서와 얌만', async () => {
  const { sql, hit } = await setup();
  let [status, data] = await hit('fixture-du', { action: 'entry', section: 'meal', body: '돈가스' });
  assert.equal(status, 201);
  [status, data] = await hit('fixture-du');
  assert.equal(status, 200);
  assert.equal(data.viewer, 'du');
  assert.equal(data.entries[0].body, '돈가스');
  [status, data] = await hit('fixture-admin');
  assert.equal(status, 200);
  assert.equal(data.viewer, 'admin');
  assert.equal((await hit('nobody'))[0], 401);
  assert.equal((await hit('fixture-du', null, '&date=12-18'))[0], 400);
  assert.equal((await hit('fixture-du', null, '&date=2026-13-45'))[0], 400);
  sql.close();
});
