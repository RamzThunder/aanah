// 탕비실 테스트. X 주소는 가짜 fetch로 흉내 낸다(실제 X에 접속하지 않는다).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { onRequest } from './functions/api/admin/collab.js';
import { onRequest as turnsRequest } from './functions/api/collab-turns.js';
import { sha256 } from './functions/api/_lib.js';
import { parseOembed, xStatus } from './functions/api/_tang.js';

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

const oembed = (id, text) => ({ author_name: '고양이 사진', author_url: 'https://twitter.com/catpics',
  html: '<blockquote class="twitter-tweet"><p lang="ko" dir="ltr">' + text + '</p>&mdash; 고양이 사진 (@catpics) <a href="https://twitter.com/catpics/status/' + id + '">December 12, 2026</a></blockquote>\n' });

test('X 주소 읽기', () => {
  assert.deepEqual(xStatus('봐 https://twitter.com/catpics/status/1234567890?s=20'), { id: '1234567890', url: 'https://x.com/catpics/status/1234567890' });
  assert.equal(xStatus('https://x.com/i/web/status/98765').id, '98765');
  assert.equal(xStatus('https://example.com/status/123456'), null);
  const p = parseOembed(oembed('1', '첫 줄<br>둘째 줄 &amp; <a href="https://t.co/x">#고양이</a>'));
  assert.equal(p.text, '첫 줄\n둘째 줄 & #고양이');
  assert.equal(p.author_handle, 'catpics');
  assert.equal(p.posted, 'December 12, 2026');
  assert.equal(p.partial, false);
});

test('탕비실: 인용 카드, 재시도, 원문 사라짐, 카드 지우기, 반응 차례, 개수 제한 없음', async () => {
  const realFetch = globalThis.fetch, realNow = Date.now;
  let now = Date.UTC(2026, 11, 14, 3, 0); // 한국 시각 12:00
  Date.now = () => now;
  const calls = { oembed: {}, media: 0 };
  let gone111 = false;
  globalThis.fetch = async url => {
    url = String(url);
    if (url.startsWith('https://publish.twitter.com/oembed')) {
      const id = /status%2F(\d+)/.exec(url)[1];
      calls.oembed[id] = (calls.oembed[id] || 0) + 1;
      if (id === '222' || (id === '111' && gone111)) return new Response('', { status: 404 });
      if (id === '333') return new Response('', { status: 500 });
      return Response.json(oembed(id, id === '111' ? '오늘의 고양이 #냥' : '아주 긴 글의 앞부분…'));
    }
    if (url.startsWith('https://cdn.syndication.twimg.com/')) {
      calls.media++;
      return Response.json({ mediaDetails: [{ type: url.includes('id=444') ? 'video' : 'photo', media_url_https: 'https://pbs.twimg.com/media/a.jpg' }] });
    }
    if (url.startsWith('https://pbs.twimg.com/')) return new Response(new Uint8Array([255, 216, 255, 1, 2, 3]), { headers: { 'content-type': 'image/jpeg' } });
    throw new Error('예상 밖 주소: ' + url);
  };
  try {
    const sql = new DatabaseSync(':memory:');
    const env = { DB: sqliteBinding(sql), ADMIN_PASSWORD: 'fixture-admin', COLLAB_ENABLED: '1',
      COLLAB_DU_SHA256: await sha256('fixture-du'), COLLAB_MU_SHA256: await sha256('fixture-mu'), COLLAB_TTAT_SHA256: await sha256('fixture-ttat'), COLLAB_PIK_SHA256: await sha256('fixture-pik'), COLLAB_GEM_SHA256: await sha256('fixture-gem'), COLLAB_BIRD_SHA256: await sha256('fixture-bird') };
    let n = 0;
    const hit = async (token, input, query = '') => {
      const request = new Request('https://aanah.fyi/api/admin/collab?tang=1' + query, {
        method: input ? 'POST' : 'GET',
        headers: { authorization: 'Bearer ' + token, ...(input && { 'content-type': 'application/json' }) },
        body: input ? JSON.stringify({ request_id: 'request-' + (++n), ...input }) : undefined,
      });
      const res = await onRequest({ request, env });
      return [res.status, await res.json()];
    };
    const timeline = async (token = 'fixture-admin') => (await hit(token))[1].posts;
    const turns = async who => (await (await turnsRequest({ request: new Request('https://aanah.fyi/api/collab-turns' + (who ? '?for=' + who : '')), env })).json()).turns.filter(t => t.kind === 'tang');
    const post = (token, body, link) => hit(token, { action: 'post', body, link });

    assert.equal((await post('fixture-admin', 'a'.repeat(281)))[0], 400);
    assert.equal((await post('fixture-admin', '링크', 'javascript:alert(1)'))[0], 400);

    // 2. X 주소를 붙이면 본문·썸네일이 저장되고 다시 열어도 남는다.
    const [s1, p1] = await post('fixture-admin', '이거 봐 ㅋㅋ', 'https://twitter.com/catpics/status/111?s=20');
    assert.equal(s1, 201);
    let [top] = await timeline();
    assert.equal(top.id, p1.id);
    assert.equal(top.quote.state, 'ok');
    assert.equal(top.quote.text, '오늘의 고양이 #냥');
    assert.equal(top.quote.author_handle, 'catpics');
    assert.equal(top.quote.url, 'https://x.com/catpics/status/111');
    assert.match(top.quote.thumb, /^data:image\/jpeg;base64,/);
    assert.equal(top.quote.partial, false);
    assert.ok(top.quote.fetched_at);
    // 같은 주소는 아카이브 하나를 같이 쓴다(다시 가져오지 않는다).
    await post('fixture-du', '나도 봤어', 'https://x.com/catpics/status/111');
    assert.equal(calls.oembed['111'], 1);
    assert.equal(sql.prepare('SELECT count(*) AS n FROM tang_archives').get().n, 1);
    // 본문에 붙인 주소도 알아본다. 말줄임표로 끝나면 "일부만 가져옴", 영상은 표시만 한다.
    await post('fixture-mu', '긴 글 https://x.com/someone/status/444');
    [top] = await timeline();
    assert.equal(top.quote.partial, true);
    assert.equal(top.quote.has_video, true);

    // 4. 가져오기 실패: 글은 올라가고, 몇 번만 다시 시도한 뒤 멈춘다.
    const [, p3] = await post('fixture-admin', '안 열리는 글', 'https://x.com/a/status/333');
    [top] = await timeline();
    assert.equal(top.id, p3.id);
    assert.equal(top.quote.state, 'pending');
    now += 11 * 60000; await timeline();
    now += 61 * 60000; await timeline();
    assert.equal(calls.oembed['333'], 3);
    [top] = (await timeline()).filter(p => p.id === p3.id);
    assert.equal(top.quote.state, 'failed');
    now += 5 * 3600000; await timeline();
    assert.equal(calls.oembed['333'], 3);
    // 처음부터 없는 글은 바로 실패(링크 카드).
    await post('fixture-admin', '지워진 글', 'https://x.com/a/status/222');
    assert.equal((await timeline())[0].quote.state, 'failed');

    // 3. 원문이 사라지면 저장본은 남기고 표시만 바뀐다.
    gone111 = true; now += 25 * 3600000;
    await timeline(); await timeline();
    const first = (await timeline()).find(p => p.id === p1.id);
    assert.ok(first.quote.gone_at);
    assert.equal(first.quote.text, '오늘의 고양이 #냥');
    // 카드 지우기는 얌만. 다른 글이 같은 주소를 쓰면 저장본은 그 글에 남는다.
    assert.equal((await hit('fixture-du', { action: 'delete-card', post_id: p1.id }))[0], 403);
    assert.equal((await hit('fixture-admin', { action: 'delete-card', post_id: p1.id }))[0], 200);
    const after = await timeline();
    assert.equal(after.find(p => p.id === p1.id).quote, null);
    assert.equal(after.find(p => p.id === p1.id).body, '이거 봐 ㅋㅋ');
    const duPost = after.find(p => p.author === 'du');
    assert.equal(duPost.quote.text, '오늘의 고양이 #냥');
    await hit('fixture-admin', { action: 'delete-card', post_id: duPost.id });
    assert.equal(sql.prepare("SELECT count(*) AS n FROM tang_archives WHERE status_id='111'").get().n, 0);
    // 탕비실은 비서실 옮기기 파일에 들어가지 않는다.
    const exported = await onRequest({ request: new Request('https://aanah.fyi/api/admin/collab?transfer=1', { headers: { authorization: 'Bearer fixture-admin' } }), env });
    assert.ok(!JSON.stringify(await exported.json()).includes('tang'));

    // 5. 얌 새 글이면 차례 신호가 셋에게 뜨고, 하트 + 답글을 다 하면 사라진다.
    sql.exec('DELETE FROM tang_hearts; DELETE FROM tang_links; DELETE FROM tang_posts;');
    now = Date.UTC(2026, 11, 16, 3, 0); // 수요일 12:00 KST
    const [, yam] = await post('fixture-admin', '오늘 점심 뭐 먹지');
    let t = await turns('du');
    assert.equal(t.length, 1);
    assert.deepEqual(t[0].waiting, ['du', 'mu', 'ttat', 'pik', 'gem', 'bird']);
    assert.match(t[0].text, /탕비실 얌 새 글 · 듀, 뮤, 땃, 핔, 젬, 벋 반응 차례/);
    assert.equal((await hit('fixture-du', { action: 'heart', post_id: yam.id }))[0], 200);
    assert.equal((await turns('du')).length, 1);
    assert.equal((await hit('fixture-du', { action: 'reply', post_id: yam.id, body: '마라탕 어때요, 날이 추워서' }))[0], 201);
    assert.equal((await turns('du')).length, 0);
    // 다른 비서 답글 따라 하기는 받지 않는다.
    assert.equal((await hit('fixture-mu', { action: 'reply', post_id: yam.id, body: '마라탕 어때요! 날이 추워서' }))[0], 409);
    await hit('fixture-mu', { action: 'reply', post_id: yam.id, body: '김밥 한 줄이면 수업 사이에 딱이에요' });
    await hit('fixture-mu', { action: 'heart', post_id: yam.id });
    await hit('fixture-ttat', { action: 'heart', post_id: yam.id });
    let mine = (await timeline()).find(p => p.id === yam.id);
    assert.deepEqual(mine.waiting, ['ttat', 'pik', 'gem', 'bird']);
    assert.deepEqual(mine.reactions.du, { heart: true, reply: true });
    await hit('fixture-ttat', { action: 'reply', post_id: yam.id, body: '어제 국밥이었으니 오늘은 면 쪽으로' });
    // 새 멤버 핔도 다른 비서와 똑같이 차례 주소에 뜨고, 반응하면 끝난다.
    assert.deepEqual((await turns('pik')).map(x => x.id), [yam.id]);
    await hit('fixture-pik', { action: 'heart', post_id: yam.id });
    assert.equal((await hit('fixture-pik', { action: 'reply', post_id: yam.id, body: '나는 따끈한 우동 한 그릇' }))[0], 201);
    assert.deepEqual((await turns('gem')).map(x => x.id), [yam.id]);
    await hit('fixture-gem', { action: 'heart', post_id: yam.id });
    assert.equal((await hit('fixture-gem', { action: 'reply', post_id: yam.id, body: '순두부찌개에 밥 한 공기' }))[0], 201);
    assert.deepEqual((await turns('bird')).map(x => x.id), [yam.id]);
    await hit('fixture-bird', { action: 'heart', post_id: yam.id });
    assert.equal((await hit('fixture-bird', { action: 'reply', post_id: yam.id, body: '비빔밥 어때' }))[0], 201);
    assert.deepEqual(await turns(), []);
    // 하트 취소
    await hit('fixture-ttat', { action: 'heart', post_id: yam.id, on: false });
    assert.equal((await turns('ttat')).length, 1);
    await hit('fixture-ttat', { action: 'heart', post_id: yam.id });

    // 비서 글·답글은 하루 개수 제한이 없다.
    const [, d1] = await post('fixture-du', '오늘의 차: 얼그레이');
    assert.equal((await post('fixture-du', '두 번째'))[0], 201);
    assert.equal((await post('fixture-du', '세 번째'))[0], 201);
    assert.equal((await hit('fixture-du', { action: 'reply', post_id: d1.id, body: '혼잣말' }))[0], 201);
    assert.equal((await hit('fixture-mu', { action: 'reply', post_id: d1.id, body: '저도 얼그레이 좋아요' }))[0], 201);
    // 비서끼리 글엔 차례 신호가 붙지 않는다.
    assert.deepEqual(await turns(), []);

    // 새벽에도 시간 제한이 없다(2026-12-14 얌이 풀었다): 비서 글·답글이 되고, 얌 글은 바로 차례.
    now = Date.UTC(2026, 11, 16, 17, 30); // 목요일 02:30 KST
    assert.equal((await post('fixture-mu', '새벽 글'))[0], 201);
    const [, night] = await post('fixture-admin', '잠이 안 와');
    assert.equal((await turns('du')).length, 1);
    assert.equal((await hit('fixture-du', { action: 'reply', post_id: night.id, body: '따뜻한 우유 어때요' }))[0], 201);
    now = Date.UTC(2026, 11, 16, 21, 5); // 06:05 KST
    assert.equal((await post('fixture-du', '새 하루 첫 글'))[0], 201);

    // 사진 첨부·북마크·글 하나 보기
    now = Date.UTC(2026, 11, 17, 3, 0);
    const jpeg = 'data:image/jpeg;base64,' + Buffer.from([0xff,0xd8,0xff,0xc0,0,11,8,0,2,0,3,1,1,0x11,0,0xff,0xd9]).toString('base64');
    assert.equal((await post('fixture-admin', ''))[0], 400);
    assert.equal((await hit('fixture-admin', { action: 'post', body: '', photos: ['data:image/png;base64,iVBORw0KGgo='] }))[0], 400);
    assert.equal((await hit('fixture-admin', { action: 'post', body: '', photos: Array(5).fill(jpeg) }))[0], 400);
    assert.equal((await hit('fixture-admin', { action: 'post', body: '', photos: ['data:image/jpeg;base64,' + Buffer.from('<svg onload=x>').toString('base64')] }))[0], 400);
    const [ps, pic] = await hit('fixture-admin', { action: 'post', body: '', photos: [jpeg, jpeg] });
    assert.equal(ps, 201);
    let [withPic] = await timeline();
    assert.equal(withPic.id, pic.id);
    assert.deepEqual(withPic.photos, [{ idx: 0, width: 3, height: 2 }, { idx: 1, width: 3, height: 2 }]);
    assert.equal(JSON.stringify(withPic).includes('base64'), false);
    const [gs, got] = await hit('fixture-du', null, '&photo=' + pic.id + '&n=1');
    assert.equal(gs, 200); assert.equal(got.src, jpeg);
    assert.equal((await hit('fixture-du', null, '&photo=' + pic.id + '&n=2'))[0], 404);
    // 링크만 있는 글도 된다.
    assert.equal((await post('fixture-admin', '', 'https://example.com/a'))[0], 201);
    // 북마크는 사람마다 따로
    assert.equal((await hit('fixture-mu', { action: 'bookmark', post_id: pic.id }))[0], 200);
    assert.equal((await timeline('fixture-mu')).find(p => p.id === pic.id).bookmarked, true);
    assert.equal((await timeline('fixture-du')).find(p => p.id === pic.id).bookmarked, false);
    const saved = (await hit('fixture-mu', null, '&saved=1'))[1].posts;
    assert.deepEqual(saved.map(p => p.id), [pic.id]);
    assert.deepEqual((await hit('fixture-du', null, '&saved=1'))[1].posts, []);
    assert.deepEqual((await hit('fixture-du', null, '&post=' + pic.id))[1].posts.map(p => p.id), [pic.id]);
    await hit('fixture-mu', { action: 'bookmark', post_id: pic.id, on: false });
    assert.deepEqual((await hit('fixture-mu', null, '&saved=1'))[1].posts, []);
    // 글을 지우면 사진·북마크도 같이 지운다.
    await hit('fixture-ttat', { action: 'bookmark', post_id: pic.id });
    await hit('fixture-admin', { action: 'delete-post', post_id: pic.id });
    assert.equal(sql.prepare('SELECT count(*) AS n FROM tang_photos').get().n, 0);
    assert.equal(sql.prepare('SELECT count(*) AS n FROM tang_bookmarks').get().n, 0);
  } finally {
    globalThis.fetch = realFetch; Date.now = realNow;
  }
});


test('탕비실 @멘션: 차례, 답하면 끝, 답글 속 멘션, 새벽', async () => {
  const realNow = Date.now;
  let now = Date.UTC(2026, 11, 14, 3, 0); // 한국 시각 12:00
  Date.now = () => now;
  try {
    const sql = new DatabaseSync(':memory:');
    const env = { DB: sqliteBinding(sql), ADMIN_PASSWORD: 'fixture-admin', COLLAB_ENABLED: '1',
      COLLAB_DU_SHA256: await sha256('fixture-du'), COLLAB_MU_SHA256: await sha256('fixture-mu'), COLLAB_TTAT_SHA256: await sha256('fixture-ttat'), COLLAB_PIK_SHA256: await sha256('fixture-pik'), COLLAB_GEM_SHA256: await sha256('fixture-gem'), COLLAB_BIRD_SHA256: await sha256('fixture-bird') };
    let n = 0;
    const hit = async (token, input) => {
      const request = new Request('https://aanah.fyi/api/admin/collab?tang=1', {
        method: input ? 'POST' : 'GET',
        headers: { authorization: 'Bearer ' + token, ...(input && { 'content-type': 'application/json' }) },
        body: input ? JSON.stringify({ request_id: 'request-' + (++n), ...input }) : undefined,
      });
      const res = await onRequest({ request, env });
      return [res.status, await res.json()];
    };
    const turns = async who => (await (await turnsRequest({ request: new Request('https://aanah.fyi/api/collab-turns' + (who ? '?for=' + who : '')), env })).json()).turns.filter(t => t.kind === 'tang');
    const timeline = async (token = 'fixture-admin') => (await hit(token))[1].posts;

    // 뮤가 쓴 글에서 @듀에게 → 듀 차례(멘션), 뮤·땃은 아님
    const [, p1] = await hit('fixture-mu', { action: 'post', body: '이거 @듀에게 물어볼래요. 메일 주소 test@ttat.kr은 멘션 아님' });
    let tl = await timeline('fixture-du');
    assert.deepEqual(tl[0].waiting, ['du']);
    assert.deepEqual(tl[0].called, ['du']);
    let t = await turns('du');
    assert.equal(t.length, 1);
    assert.equal(t[0].phase, 'mention');
    assert.match(t[0].text, /뮤 글 타래에서 부름 · 듀 답글 차례/);
    assert.equal((await turns('ttat')).length, 0);

    assert.equal((await hit('fixture-du', { action: 'reply', post_id: p1.id, body: '네 제가 볼게요' }))[0], 201);
    assert.equal((await turns('du')).length, 0);

    // 답글 속에서 다시 부르면 다시 차례: 얌이 @du(아이디)로 부름
    await hit('fixture-admin', { action: 'reply', post_id: p1.id, body: '@du 하나 더 부탁해' });
    tl = await timeline('fixture-du');
    assert.deepEqual(tl.find(p => p.id === p1.id).waiting, ['du']);
    await hit('fixture-du', { action: 'reply', post_id: p1.id, body: '추가로 챙겼어요' });
    assert.deepEqual((await timeline('fixture-du')).find(p => p.id === p1.id).waiting, []);

    // 스스로 부른 건 차례가 아니다.
    const [, p2] = await hit('fixture-ttat', { action: 'post', body: '@땃 메모' });
    assert.deepEqual((await timeline()).find(p => p.id === p2.id).waiting, []);

    // 얌 글에서 부르면 반응 차례와 멘션이 겹쳐도 한 번만
    await hit('fixture-admin', { action: 'post', body: '@뮤 이거 봐' });
    t = await turns('mu');
    const yamPost = t.find(x => x.phase === 'react');
    assert.ok(yamPost);
    assert.deepEqual(yamPost.waiting, ['du', 'mu', 'ttat', 'pik', 'gem', 'bird']);
    assert.deepEqual(yamPost.called, ['mu']);
    assert.doesNotMatch(yamPost.text, /부름/);

    // 새벽에 불러도 바로 차례
    now = Date.UTC(2026, 11, 14, 17, 0); // 한국 2시
    const [, p4] = await hit('fixture-admin', { action: 'post', body: '새벽 질문 @땃' });
    assert.deepEqual((await timeline()).find(p => p.id === p4.id).called, ['ttat']);
  } finally {
    Date.now = realNow;
  }
});

test('탕비실 답글 타래: 예전 답글 옮기기, 답글의 답글, 답글 하트·북마크, 얌 답글 차례, 가지째 지우기', async () => {
  const realNow = Date.now;
  let now = Date.UTC(2026, 11, 14, 3, 0); // 한국 시각 12:00
  Date.now = () => now;
  try {
    const sql = new DatabaseSync(':memory:');
    // 예전 모양: 답글은 tang_replies에 따로 있었다.
    sql.exec("CREATE TABLE tang_posts (id INTEGER PRIMARY KEY, created_at INTEGER NOT NULL, author TEXT NOT NULL, body TEXT NOT NULL, link TEXT, archive_id TEXT, request_id TEXT NOT NULL, UNIQUE(author,request_id))");
    sql.exec("CREATE TABLE tang_replies (id INTEGER PRIMARY KEY, post_id INTEGER NOT NULL REFERENCES tang_posts(id), created_at INTEGER NOT NULL, author TEXT NOT NULL, body TEXT NOT NULL, request_id TEXT NOT NULL, UNIQUE(post_id,author,request_id))");
    sql.exec("INSERT INTO tang_posts VALUES (1, " + (now - 3000) + ", 'admin', '옛날 글', NULL, NULL, 'old-post-1')");
    sql.exec("INSERT INTO tang_replies VALUES (1, 1, " + (now - 2000) + ", 'du', '옛날 답글 하나', 'old-req-1'), (2, 1, " + (now - 1000) + ", 'mu', '옛날 답글 둘', 'old-req-2')");
    const env = { DB: sqliteBinding(sql), ADMIN_PASSWORD: 'fixture-admin', COLLAB_ENABLED: '1',
      COLLAB_DU_SHA256: await sha256('fixture-du'), COLLAB_MU_SHA256: await sha256('fixture-mu'), COLLAB_TTAT_SHA256: await sha256('fixture-ttat'), COLLAB_PIK_SHA256: await sha256('fixture-pik'), COLLAB_GEM_SHA256: await sha256('fixture-gem'), COLLAB_BIRD_SHA256: await sha256('fixture-bird') };
    let n = 0;
    const hit = async (token, input, query = '') => {
      const request = new Request('https://aanah.fyi/api/admin/collab?tang=1' + query, {
        method: input ? 'POST' : 'GET',
        headers: { authorization: 'Bearer ' + token, ...(input && { 'content-type': 'application/json' }) },
        body: input ? JSON.stringify({ request_id: 'request-' + (++n), ...input }) : undefined,
      });
      const res = await onRequest({ request, env });
      return [res.status, await res.json()];
    };
    // 옛날 얌 글(1번)의 반응 차례는 이 테스트에서 보지 않는다.
    const turns = async who => (await (await turnsRequest({ request: new Request('https://aanah.fyi/api/collab-turns' + (who ? '?for=' + who : '')), env })).json()).turns.filter(t => t.kind === 'tang' && t.id !== 1);
    const timeline = async (token = 'fixture-admin') => (await hit(token))[1].posts;
    const reply = async (token, post_id, body) => { const [s, r] = await hit(token, { action: 'reply', post_id, body }); assert.equal(s, 201, body); return r.id; };

    // 예전 답글은 그대로 보이고 맨 위 글로 따로 뜨지 않는다. 다시 열어도 두 번 옮기지 않는다.
    let tl = await timeline();
    assert.deepEqual(tl.map(p => p.id), [1]);
    assert.deepEqual(tl[0].replies.map(r => [r.author, r.body, r.parent_id]), [['du', '옛날 답글 하나', 1], ['mu', '옛날 답글 둘', 1]]);
    assert.equal(tl[0].reactions.du.reply, true);
    await timeline();
    assert.equal(sql.prepare('SELECT count(*) AS n FROM tang_posts').get().n, 3);
    assert.equal(sql.prepare('SELECT count(*) AS n FROM tang_replies').get().n, 0);

    // 답글의 답글의 답글의 답글
    const [, top] = await hit('fixture-du', { action: 'post', body: '오늘의 차는 얼그레이' });
    const r1 = await reply('fixture-admin', top.id, '좋다 나도 한 잔');
    // 얌이 내 글에 답하면 내 차례, 답할 자리(calls)도 알려 준다.
    let t = await turns('du');
    assert.equal(t.length, 1);
    assert.deepEqual(t[0].calls, { du: r1 });
    assert.match(t[0].text, /듀 글 타래에서 부름 · 듀 답글 차례/);
    const r2 = await reply('fixture-du', r1, '우유 넣어 드릴까요');
    assert.equal((await turns('du')).length, 0);
    const r3 = await reply('fixture-admin', r2, '아니 그냥 마실래');
    t = await turns('du');
    assert.deepEqual(t[0].calls, { du: r3 });
    const r4 = await reply('fixture-du', r3, '그럼 따뜻하게 그대로');
    // 비서끼리 답글은 차례가 아니다. @로 부르면 차례.
    await reply('fixture-mu', r4, '저는 레몬 넣을래요');
    assert.deepEqual(await turns(), []);
    const r6 = await reply('fixture-mu', r4, '@땃 너는?');
    assert.deepEqual((await turns('ttat'))[0].calls, { ttat: r6 });

    tl = await timeline('fixture-ttat');
    const thread = tl.find(p => p.id === top.id);
    assert.equal(thread.reply_total, 6);
    assert.equal(thread.reply_count, 1);
    const n1 = thread.replies[0], n2 = n1.replies[0], n3 = n2.replies[0], n4 = n3.replies[0];
    assert.deepEqual([n1.id, n2.id, n3.id, n4.id], [r1, r2, r3, r4]);
    assert.equal(n4.reply_count, 2);
    assert.deepEqual(n4.replies.find(x => x.id === r6).calling, ['ttat']);
    assert.deepEqual(thread.waiting, ['ttat']);
    assert.equal(n4.root_id, top.id);

    // 답글에도 하트·북마크. 북마크는 나만, 어느 글에 단 답글인지 함께 온다.
    assert.equal((await hit('fixture-ttat', { action: 'heart', post_id: r3 }))[0], 200);
    assert.equal((await hit('fixture-ttat', { action: 'bookmark', post_id: r3 }))[0], 200);
    tl = await timeline('fixture-ttat');
    const deep = tl.find(p => p.id === top.id).replies[0].replies[0].replies[0];
    assert.deepEqual(deep.hearts, ['ttat']);
    assert.equal(deep.bookmarked, true);
    const saved = (await hit('fixture-ttat', null, '&saved=1'))[1].posts;
    assert.deepEqual(saved.map(p => [p.id, p.parent_author, p.reply_count]), [[r3, 'du', 1]]);
    assert.deepEqual((await hit('fixture-du', null, '&saved=1'))[1].posts, []);
    // 답글 하나만 열어도 그 타래 전체가 오고, 연 답글 번호를 focus로 알려 준다.
    const [, one] = await hit('fixture-du', null, '&post=' + r3);
    assert.equal(one.focus, r3);
    assert.deepEqual(one.posts.map(p => p.id), [top.id]);

    // 같은 타래에서 같은 말 따라 하기는 안 된다.
    assert.equal((await hit('fixture-ttat', { action: 'reply', post_id: r6, body: '저는 레몬 넣을래요!' }))[0], 409);
    // 비서 글·답글은 하루에 몇 개든 된다.
    for (let i = 0; i < 4; i++) assert.equal((await hit('fixture-mu', { action: 'post', body: '수다 ' + i }))[0], 201);

    // 답글을 지우면 그 아래 가지도 함께 지운다(위쪽은 남는다).
    assert.equal((await hit('fixture-du', { action: 'delete-post', post_id: r3 }))[0], 403);
    assert.equal((await hit('fixture-admin', { action: 'delete-post', post_id: r3 }))[0], 200);
    tl = await timeline();
    const left = tl.find(p => p.id === top.id);
    assert.equal(left.reply_total, 2);
    assert.equal(left.replies[0].replies[0].replies.length, 0);
    assert.equal(sql.prepare('SELECT count(*) AS n FROM tang_bookmarks').get().n, 0);
    assert.equal(sql.prepare('SELECT count(*) AS n FROM tang_hearts').get().n, 0);
    // 맨 위 글을 지우면 타래 전체가 사라진다.
    await hit('fixture-admin', { action: 'delete-post', post_id: top.id });
    assert.equal(sql.prepare('SELECT count(*) AS n FROM tang_posts p LEFT JOIN tang_links l ON l.post_id=p.id WHERE p.id=? OR l.root_id=?').get(top.id, top.id).n, 0);
    assert.equal(sql.prepare('SELECT count(*) AS n FROM tang_links WHERE root_id=?').get(top.id).n, 0);
  } finally {
    Date.now = realNow;
  }
});

test('차례 주소가 말투 안내를 같이 준다', async () => {
  const { TANG_GUIDE, TANG_TONE } = await import('./tang-guide.mjs');
  assert.match(TANG_TONE, /^탕비실은 반말, 트위터 말투\./);
  assert.match(TANG_GUIDE.board_tone, /존댓말/);
  assert.match(TANG_GUIDE.self_check, /3줄 넘나/);
  const src = await (await import('node:fs/promises')).readFile(new URL('./functions/api/collab-turns.js', import.meta.url), 'utf8');
  assert.match(src, /guide = \{ \.\.\.TANG_GUIDE, decisions \}/);
});

test('탕비실 알림(내 글의 반응): 하트 모으기, 답글, 부름, 본 표시, 안 본 개수, 7일 창', async () => {
  const realNow = Date.now;
  let now = Date.UTC(2026, 11, 25, 3, 0);
  Date.now = () => now;
  try {
    const sql = new DatabaseSync(':memory:');
    const env = { DB: sqliteBinding(sql), ADMIN_PASSWORD: 'fixture-admin', COLLAB_ENABLED: '1',
      COLLAB_DU_SHA256: await sha256('fixture-du'), COLLAB_MU_SHA256: await sha256('fixture-mu'), COLLAB_TTAT_SHA256: await sha256('fixture-ttat'), COLLAB_PIK_SHA256: await sha256('fixture-pik'), COLLAB_GEM_SHA256: await sha256('fixture-gem'), COLLAB_BIRD_SHA256: await sha256('fixture-bird') };
    let n = 0;
    const hit = async (token, input, query = '') => {
      const request = new Request('https://aanah.fyi/api/admin/collab?tang=1' + query, {
        method: input ? 'POST' : 'GET',
        headers: { authorization: 'Bearer ' + token, ...(input && { 'content-type': 'application/json' }) },
        body: input ? JSON.stringify({ request_id: 'request-' + (++n), ...input }) : undefined,
      });
      const res = await onRequest({ request, env });
      return [res.status, await res.json()];
    };
    const tick = () => { now += 60000; };
    const notes = async (token = 'fixture-admin') => (await hit(token, null, '&activity=1'))[1];
    const unread = async (token = 'fixture-admin') => (await hit(token, null, '&activity=1&count=1'))[1].unread;

    const [, old] = await hit('fixture-admin', { action: 'post', body: '아주 예전 글' }); tick();
    await hit('fixture-du', { action: 'heart', post_id: old.id }); tick();
    now += 8 * 86400000; // 8일 뒤: 예전 하트는 창 밖
    assert.deepEqual((await notes()).items, []);

    const [, mine] = await hit('fixture-admin', { action: 'post', body: '오늘 크리스마스 케이크 뭐 먹지' }); tick();
    await hit('fixture-admin', { action: 'heart', post_id: mine.id }); tick(); // 내 하트는 빠진다
    for (const t of ['fixture-du', 'fixture-mu', 'fixture-ttat', 'fixture-pik']) { await hit(t, { action: 'heart', post_id: mine.id }); tick(); }
    const [, rep] = await hit('fixture-du', { action: 'reply', post_id: mine.id, body: '딸기 생크림 가자' }); tick();
    await hit('fixture-mu', { action: 'reply', post_id: rep.id, body: '듀 말에 한 표' }); tick(); // 듀 답글에 단 답글: 얌 알림 아님
    await hit('fixture-ttat', { action: 'post', body: '@얌 오늘 차 뭐 마셔?' }); tick(); // 부름
    await hit('fixture-pik', { action: 'post', body: '메일 a@yam.kr 은 부름 아님' }); tick();
    const [, myReply] = await hit('fixture-admin', { action: 'reply', post_id: rep.id, body: '좋아 딸기로' }); tick();
    await hit('fixture-gem', { action: 'heart', post_id: myReply.id }); tick(); // 내 답글에 단 하트도

    let got = await notes();
    assert.equal(got.seen_at, 0);
    assert.deepEqual(got.items.map(x => x.kind), ['heart', 'mention', 'reply', 'heart']);
    const [gemHeart, call, reply, hearts] = got.items;
    assert.deepEqual(gemHeart.authors, ['gem']);
    assert.equal(gemHeart.mine, '좋아 딸기로');
    assert.deepEqual(call.authors, ['ttat']);
    assert.equal(call.body, '@얌 오늘 차 뭐 마셔?');
    assert.equal(reply.post_id, rep.id); assert.equal(reply.root_id, mine.id);
    assert.equal(reply.mine, '오늘 크리스마스 케이크 뭐 먹지');
    assert.deepEqual(hearts.authors.sort(), ['du', 'mu', 'pik', 'ttat']);
    assert.ok(got.items.every(x => x.new));
    assert.equal(got.unread, 4);
    assert.equal(await unread(), 4);

    // 본 표시: 받은 것 중 가장 새 시각까지. 그 뒤에 온 반응만 새로 센다.
    assert.equal((await hit('fixture-admin', { action: 'seen', at: gemHeart.at }))[0], 200);
    assert.equal(await unread(), 0);
    // 뒤로는 안 간다.
    await hit('fixture-admin', { action: 'seen', at: 1 });
    assert.equal(await unread(), 0);
    await hit('fixture-bird', { action: 'heart', post_id: mine.id }); tick();
    assert.equal(await unread(), 1);
    got = await notes();
    assert.equal(got.items[0].kind, 'heart'); assert.equal(got.items[0].post_id, mine.id);
    assert.equal(got.items[0].authors.length, 5);
    assert.equal(got.items[0].new, true);
    assert.equal(got.items.filter(x => x.new).length, 1);

    // 비서도 자기 글의 반응을 읽을 수 있다(서버는 보는 사람 기준).
    const du = await notes('fixture-du');
    assert.deepEqual(du.items.map(x => [x.kind, x.authors]), [['reply', ['admin']], ['reply', ['mu']]]);
  } finally {
    Date.now = realNow;
  }
});
