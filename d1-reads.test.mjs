// D1 읽은 줄 수 지키기(2026-12-17 하루 한도 500만 줄 초과 뒤).
// D1은 훑은 줄을 모두 센다. 그래서 자주 불리는 주소(차례 주소, 탕비실 화면, 사무실 15초 다시 보기)가
// 글이 늘어도 표 전체를 훑지 않는지 SQLite 실행 계획으로 확인한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { onRequest } from './functions/api/admin/collab.js';
import { onRequest as turnsRequest } from './functions/api/collab-turns.js';
import { sha256 } from './functions/api/_lib.js';
import { recentRoots } from './functions/api/_tang.js';

function setupDb() {
  const sql = new DatabaseSync(':memory:');
  const log = [];
  function wrap(q, values = []) {
    const stmt = () => { log.push(q); return sql.prepare(q); };
    return {
      bind: (...args) => wrap(q, args),
      all: async () => ({ results: stmt().all(...values) }),
      first: async () => stmt().get(...values) ?? null,
      run: async () => { const t = stmt(); return t.columns().length ? { results: t.all(...values) } : { meta: t.run(...values) }; },
    };
  }
  const DB = { prepare: wrap, batch: async stmts => {
    sql.exec('BEGIN');
    try { const out = []; for (const s of stmts) out.push(await s.run()); sql.exec('COMMIT'); return out; }
    catch (error) { sql.exec('ROLLBACK'); throw error; }
  } };
  return { sql, DB, log };
}

async function setup() {
  const { sql, DB, log } = setupDb();
  const env = { DB, ADMIN_PASSWORD: 'fixture-admin', COLLAB_ENABLED: '1',
    COLLAB_DU_SHA256: await sha256('fixture-du'), COLLAB_MU_SHA256: await sha256('fixture-mu'), COLLAB_TTAT_SHA256: await sha256('fixture-ttat'),
    COLLAB_PIK_SHA256: await sha256('fixture-pik'), COLLAB_GEM_SHA256: await sha256('fixture-gem') };
  let n = 0;
  const hit = async (token, query, input) => {
    const res = await onRequest({ request: new Request('https://aanah.fyi/api/admin/collab' + query, {
      method: input ? 'POST' : 'GET',
      headers: { authorization: 'Bearer ' + token, ...(input && { 'content-type': 'application/json' }) },
      body: input ? JSON.stringify({ request_id: 'request-' + (++n), ...input }) : undefined,
    }), env });
    return [res.status, await res.json()];
  };
  const turns = async () => (await turnsRequest({ request: new Request('https://aanah.fyi/api/collab-turns?for=du'), env })).json();
  // 표를 만든다(첫 요청들).
  for (const q of ['', '?tang=1', '?office=1', '?morning=1']) await hit('fixture-admin', q);
  await turns();
  return { sql, log, hit, turns };
}

// 탕비실 글 1500개: 맨 위 글 하나마다 답글 두 개쯤, 하트도 조금.
function seedTang(sql, total = 1500) {
  const who = ['du', 'mu', 'ttat', 'pik', 'gem', 'admin'];
  const post = sql.prepare('INSERT INTO tang_posts(created_at,author,body,request_id) VALUES(?,?,?,?)');
  const link = sql.prepare('INSERT INTO tang_links(post_id,parent_id,root_id) VALUES(?,?,?)');
  const heart = sql.prepare('INSERT OR IGNORE INTO tang_hearts(post_id,author,created_at) VALUES(?,?,?)');
  sql.exec('BEGIN');
  let root = null;
  for (let i = 1; i <= total; i++) {
    const id = Number(post.run(1_700_000_000_000 + i * 1000, who[i % who.length], '글 ' + i, 'seed-' + i).lastInsertRowid);
    if (i % 3 === 1) root = id;
    else link.run(id, i % 3 === 2 ? root : id - 1, root);
    if (i % 4 === 0) heart.run(root, who[(i + 1) % who.length], 1);
  }
  sql.exec('COMMIT');
}

// 실행 계획에 "SCAN 탕비실 표"가 있는데 최신 글부터 몇 개만 읽는 꼴(ORDER BY id DESC LIMIT)이 아니면 표 전체를 훑는 것.
const TANG = /^SCAN (p|l|q|tang_posts|tang_links|tang_hearts|tang_photos|tang_bookmarks)\b/;
function fullScans(sql, statements) {
  const out = [];
  for (const q of new Set(statements)) {
    if (!/^\s*SELECT/i.test(q)) continue;
    let plan;
    try { plan = sql.prepare('EXPLAIN QUERY PLAN ' + q).all().map(r => r.detail); } catch { continue; }
    const bounded = /ORDER BY p\.id DESC LIMIT/i.test(q);
    if (plan.some(d => TANG.test(d)) && !bounded) out.push(q);
  }
  return out;
}

test('읽는 줄: 차례 주소와 탕비실 화면이 탕비실 글 전체를 훑지 않는다', async () => {
  const { sql, log, hit, turns } = await setup();
  seedTang(sql);
  log.length = 0;
  await turns();
  const [s1, page] = await hit('fixture-du', '?tang=1');
  assert.equal(s1, 200); assert.equal(page.posts.length, 30);
  const [s2, one] = await hit('fixture-du', '?tang=1&post=' + page.posts[0].id);
  assert.equal(s2, 200); assert.ok(one.posts[0].replies.length > 0);
  const [s3] = await hit('fixture-du', '?tang=1&recent=5');
  assert.equal(s3, 200);
  // 내 글의 반응(알림 탭과 빨간 숫자)도 시간 색인으로 최근 것만 읽는다.
  const [s4, notes] = await hit('fixture-admin', '?tang=1&activity=1');
  assert.equal(s4, 200); assert.ok(Array.isArray(notes.items));
  const [s5] = await hit('fixture-admin', '?tang=1&activity=1&count=1');
  assert.equal(s5, 200);
  // 알림 두 문장은 글쓴이 색인이 아니라 시간 색인으로 최근 것부터 읽어야 한다(창 밖 옛 글·하트를 읽지 않게).
  const plan = q => sql.prepare('EXPLAIN QUERY PLAN ' + q).all().map(r => r.detail).join(' | ');
  assert.match(plan(log.find(q => q.includes('FROM tang_hearts h JOIN tang_posts p'))), /tang_hearts_time/);
  assert.match(plan(log.find(q => q.includes('AS parent_author,q.body AS parent_body'))), /tang_posts_time/);
  assert.deepEqual(fullScans(sql, log), []);
});

test('읽는 줄: 최근 타래 고르기는 예전 GROUP BY와 같은 순서', async () => {
  const { sql, DB } = setupDb();
  sql.exec("CREATE TABLE tang_posts (id INTEGER PRIMARY KEY, created_at INTEGER, author TEXT, body TEXT, request_id TEXT)");
  sql.exec('CREATE TABLE tang_links (post_id INTEGER PRIMARY KEY, parent_id INTEGER NOT NULL, root_id INTEGER NOT NULL)');
  sql.exec('CREATE TABLE tang_hearts (post_id INTEGER, author TEXT, created_at INTEGER, PRIMARY KEY(post_id,author)) WITHOUT ROWID');
  seedTang(sql, 900);
  // 오래된 타래 몇 개에 새 답글이 달려 순서가 섞이게
  const post = sql.prepare('INSERT INTO tang_posts(created_at,author,body,request_id) VALUES(1,?,?,?)');
  for (const root of [1, 301, 31]) { const id = Number(post.run('du', '늦은 답', 'late-' + root).lastInsertRowid); sql.prepare('INSERT INTO tang_links VALUES(?,?,?)').run(id, root, root); }
  const old = sql.prepare('SELECT COALESCE(l.root_id,p.id) AS root, MAX(p.id) AS last FROM tang_posts p LEFT JOIN tang_links l ON l.post_id=p.id GROUP BY root ORDER BY last DESC LIMIT 40').all().map(r => r.root);
  assert.deepEqual(await recentRoots(DB, 40), old);
  assert.deepEqual((await recentRoots(DB, 40)).slice(0, 3), [31, 301, 1]);
  // 타래가 적어도 맞게 끝난다
  const { sql: s2, DB: d2 } = setupDb();
  s2.exec('CREATE TABLE tang_posts (id INTEGER PRIMARY KEY, created_at INTEGER, author TEXT, body TEXT, request_id TEXT)');
  s2.exec('CREATE TABLE tang_links (post_id INTEGER PRIMARY KEY, parent_id INTEGER NOT NULL, root_id INTEGER NOT NULL)');
  assert.deepEqual(await recentRoots(d2, 40), []);
});

test('읽는 줄: 사무실 15초 다시 보기는 바뀐 게 없으면 짧게 답한다', async () => {
  const { hit, log } = await setup();
  let [status, body] = await hit('fixture-admin', '?office=1', { action: 'send', body: '@듀 확인 부탁해요' });
  assert.equal(status, 201);
  const group = body.group;
  let [, full] = await hit('fixture-admin', '?office=1');
  assert.ok(full.stamp); assert.equal(full.messages.length, 1);
  log.length = 0;
  let [, same] = await hit('fixture-admin', '?office=1&stamp=' + encodeURIComponent(full.stamp));
  assert.deepEqual(same, { unchanged: true, stamp: full.stamp });
  // 표 준비가 끝난 뒤에는 질문 하나(stamp)만 읽는다.
  assert.equal(log.filter(q => !/schema_versions/.test(q)).length, 1);
  // 호출 하나 보기도 같은 stamp를 쓴다
  const [, call] = await hit('fixture-admin', '?office=1&group=' + group);
  assert.equal(call.stamp, full.stamp);
  // 새 말이 오면 stamp가 바뀌어 다시 다 준다
  const [, list] = await hit('fixture-du', '?office=1');
  [status] = await hit('fixture-du', '?office=1', { action: 'answer', call_id: list.mine[0].id, body: '확인했어요.' });
  assert.equal(status, 201);
  [, same] = await hit('fixture-admin', '?office=1&stamp=' + encodeURIComponent(full.stamp));
  assert.equal(same.unchanged, undefined); assert.equal(same.messages.length, 2); assert.notEqual(same.stamp, full.stamp);
  // 호출을 닫아도(말은 안 남는다) 바뀐다
  const before = same.stamp;
  [status] = await hit('fixture-admin', '?office=1', { action: 'close', group_id: group });
  assert.equal(status, 200);
  [, same] = await hit('fixture-admin', '?office=1&stamp=' + encodeURIComponent(before));
  assert.equal(same.unchanged, undefined);
});
