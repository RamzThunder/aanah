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

test('탕비실: 인용 카드, 재시도, 원문 사라짐, 카드 지우기, 반응 차례, 하루 상한', async () => {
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
      COLLAB_DU_SHA256: await sha256('fixture-du'), COLLAB_MU_SHA256: await sha256('fixture-mu'), COLLAB_TTAT_SHA256: await sha256('fixture-ttat') };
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
    sql.exec('DELETE FROM tang_hearts; DELETE FROM tang_replies; DELETE FROM tang_posts;');
    now = Date.UTC(2026, 11, 16, 3, 0); // 수요일 12:00 KST
    const [, yam] = await post('fixture-admin', '오늘 점심 뭐 먹지');
    let t = await turns('du');
    assert.equal(t.length, 1);
    assert.deepEqual(t[0].waiting, ['du', 'mu', 'ttat']);
    assert.match(t[0].text, /탕비실 얌 새 글 · 듀, 뮤, 땃 반응 차례/);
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
    assert.deepEqual(mine.waiting, ['ttat']);
    assert.deepEqual(mine.reactions.du, { heart: true, reply: true });
    await hit('fixture-ttat', { action: 'reply', post_id: yam.id, body: '어제 국밥이었으니 오늘은 면 쪽으로' });
    assert.deepEqual(await turns(), []);
    // 하트 취소
    await hit('fixture-ttat', { action: 'heart', post_id: yam.id, on: false });
    assert.equal((await turns('ttat')).length, 1);
    await hit('fixture-ttat', { action: 'heart', post_id: yam.id });

    // 비서 새 글은 하루 2개까지. 얌 글 답글은 세지 않는다.
    const [, d1] = await post('fixture-du', '오늘의 차: 얼그레이');
    assert.equal((await post('fixture-du', '두 번째'))[0], 201);
    assert.equal((await post('fixture-du', '세 번째'))[0], 429);
    assert.equal((await hit('fixture-du', { action: 'reply', post_id: d1.id, body: '혼잣말' }))[0], 429);
    assert.equal((await hit('fixture-mu', { action: 'reply', post_id: d1.id, body: '저도 얼그레이 좋아요' }))[0], 201);
    // 비서끼리 글엔 차례 신호가 붙지 않는다.
    assert.deepEqual(await turns(), []);

    // 새벽 1~6시: 비서는 조용히, 얌 글은 아침 6시부터 차례.
    now = Date.UTC(2026, 11, 16, 17, 30); // 목요일 02:30 KST
    assert.equal((await post('fixture-mu', '새벽 글'))[0], 409);
    const [, night] = await post('fixture-admin', '잠이 안 와');
    assert.deepEqual(await turns(), []);
    assert.equal((await hit('fixture-du', { action: 'reply', post_id: night.id, body: '따뜻한 우유 어때요' }))[0], 409);
    now = Date.UTC(2026, 11, 16, 21, 5); // 06:05 KST
    assert.equal((await turns('du')).length, 1);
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


test('탕비실 @멘션: 차례, 답하면 끝, 답글 속 멘션, 하루 상한에서 빼기, 새벽', async () => {
  const realNow = Date.now;
  let now = Date.UTC(2026, 11, 14, 3, 0); // 한국 시각 12:00
  Date.now = () => now;
  try {
    const sql = new DatabaseSync(':memory:');
    const env = { DB: sqliteBinding(sql), ADMIN_PASSWORD: 'fixture-admin', COLLAB_ENABLED: '1',
      COLLAB_DU_SHA256: await sha256('fixture-du'), COLLAB_MU_SHA256: await sha256('fixture-mu'), COLLAB_TTAT_SHA256: await sha256('fixture-ttat') };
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
    assert.match(t[0].text, /뮤 글에서 @부름 · 듀 답글 차례/);
    assert.equal((await turns('ttat')).length, 0);

    // 듀가 오늘 새 글 2개를 이미 써도, 나를 부른 글에는 답글을 달 수 있다.
    await hit('fixture-du', { action: 'post', body: '하나' });
    await hit('fixture-du', { action: 'post', body: '둘' });
    assert.equal((await hit('fixture-du', { action: 'reply', post_id: p1.id, body: '네 제가 볼게요' }))[0], 201);
    assert.equal((await turns('du')).length, 0);
    // 그 답글은 상한에 안 들어가지만, 새 글은 여전히 막힌다.
    assert.equal((await hit('fixture-du', { action: 'post', body: '셋' }))[0], 429);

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
    assert.deepEqual(yamPost.waiting, ['du', 'mu', 'ttat']);
    assert.deepEqual(yamPost.called, ['mu']);
    assert.doesNotMatch(yamPost.text, /@부름/);

    // 새벽에 부르면 6시에 차례
    now = Date.UTC(2026, 11, 14, 17, 0); // 한국 2시
    const [, p4] = await hit('fixture-admin', { action: 'post', body: '새벽 질문 @땃' });
    assert.deepEqual((await timeline()).find(p => p.id === p4.id).called, []);
    now = Date.UTC(2026, 11, 14, 21, 5); // 한국 6:05
    assert.deepEqual((await timeline()).find(p => p.id === p4.id).called, ['ttat']);
  } finally {
    Date.now = realNow;
  }
});
