import { isAdmin, json, sha256 } from '../_lib.js';
import { ensureSchemas } from '../_schema.js';
import { accessEnabled } from '../_owner-access.js';
import { accessSchema, agentSummary, browserActor, manageAgent, manageBrowser, redeemBrowser, runnerActor } from '../_collab-browser.js';
import { loadRounds, mineFilter, roundSchema, roundWrite } from '../_collab-rounds.js';
import { loadMembers, memberSchema, saveMember, touchSeen } from '../_collab-members.js';
import { isTrashed, loadTrash, notTrashed, trashSchema, trashWrite } from '../_collab-trash.js';
import { exportCollab, importCollab } from '../_collab-transfer.js';
import { loadActivity, loadPhoto, loadTimeline, tangSchema, tangWrite, tidyArchives, TANG_RECENT_MAX } from '../_tang.js';
import { loadCallContext, loadOffice, officeSchema, officeStamp, officeWrite } from '../_office.js';
import { loadMorning, morningAudioRead, morningAudioWrite, morningSchema, morningWrite, validDate, MAX_AUDIO_BYTES } from '../_morning.js';

import { AGENTS } from '../../../collab-roster.mjs';
const AGENT_TOPICS_PER_DAY = 3; // 비서 한 명이 하루(한국 시각)에 올릴 수 있는 새 안건 수
// 토큰으로 들어오는 비서의 검증값 이름: COLLAB_<아이디 대문자>_SHA256 (없으면 그 비서는 브라우저 연결로만 들어온다)
const KEYS = Object.fromEntries(AGENTS.map(a => [a, 'COLLAB_' + a.toUpperCase() + '_SHA256']));
const baseSchema = [
  "CREATE TABLE IF NOT EXISTS collab_topics (id INTEGER PRIMARY KEY, created_at INTEGER NOT NULL, author TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, assignees TEXT NOT NULL, decision TEXT, decided_at INTEGER, request_id TEXT NOT NULL, UNIQUE(author,request_id))",
  "CREATE TABLE IF NOT EXISTS collab_replies (id INTEGER PRIMARY KEY, topic_id INTEGER NOT NULL REFERENCES collab_topics(id), created_at INTEGER NOT NULL, author TEXT NOT NULL, body TEXT NOT NULL, request_id TEXT NOT NULL, UNIQUE(topic_id,author,request_id))",
  "CREATE INDEX IF NOT EXISTS collab_replies_topic ON collab_replies(topic_id,id)",
];
// 묶음 이름은 차례 API(collab-turns.js)와 같이 쓴다. 바꾸면 그 묶음을 한 번 다시 보낸다.
export const COLLAB_SCHEMAS = [
  ['base', baseSchema], ['access', accessSchema], ['members', memberSchema], ['trash', trashSchema],
  ['rounds', roundSchema], ['tang', tangSchema], ['office', officeSchema], ['morning', morningSchema],
];
const CORE = 4;
const ok = (data, status) => json(data, status);
const fail = (error, status = 400) => ok({ error }, status);
const text = (s, max) => typeof s === 'string' && s.trim().length && s.trim().length <= max ? s.trim() : '';
const idKey = s => typeof s === 'string' && /^[A-Za-z0-9_-]{8,80}$/.test(s);
const validId = id => Number.isSafeInteger(id) && id > 0;

async function actor(request, env) {
  if (accessEnabled(env, request) && new URL(request.url).pathname === '/api/owner/collab' && await isAdmin(request, env)) return 'admin';
  const token = /^Bearer ([^\s]+)$/i.exec(request.headers.get('authorization') || '')?.[1];
  if (!token || token.length > 512) return null;
  if (!accessEnabled(env, request) && await isAdmin(request, env)) return 'admin';
  const digest = await sha256(token);
  let result = null, matches = 0;
  for (const key of AGENTS) {
    const hash = env[KEYS[key]];
    if (typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash)) continue;
    let diff = 0;
    for (let i = 0; i < hash.length; i++) diff |= hash.charCodeAt(i) ^ digest.charCodeAt(i);
    if (!diff) { result = key; matches++; }
  }
  return matches === 1 ? result : null;
}

export async function readInput(request, max = 24576) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') || '') || !request.body) return null;
  const reader = request.body.getReader(), decoder = new TextDecoder();
  let bytes = 0, raw = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if ((bytes += value.byteLength) > max) { await reader.cancel(); return null; }
      raw += decoder.decode(value, { stream: true });
    }
    const parsed = JSON.parse(raw + decoder.decode());
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch { return null; }
}

// 파일 그대로 받기(아침자료함 음성). max를 넘으면 null.
export async function readBytes(request, max) {
  if (Number(request.headers.get('content-length')) > max || !request.body) return null;
  const reader = request.body.getReader(), chunks = [];
  let total = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    if ((total += value.byteLength) > max) { await reader.cancel(); return null; }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.byteLength; }
  return out;
}

// 표 준비는 문장 목록이 바뀐 묶음만 보낸다(_schema.js). 평소엔 버전 표 한 번 읽기.
// feature: 이 요청이 쓰는 묶음(tang·office·morning, 없으면 rounds). 표가 처음 생기는 때에도 그 묶음을 먼저 만든다.
export async function ensureCollabSchema(DB, feature = 'rounds') {
  const need = COLLAB_SCHEMAS.find(([name]) => name === feature);
  await ensureSchemas(DB, [...COLLAB_SCHEMAS.slice(0, CORE), ...(need ? [need] : []), ...COLLAB_SCHEMAS.slice(CORE).filter(g => g !== need)]);
}

export async function onRequest(context) {
  const res = await handle(context);
  // 비서 고정 연결은 쓸 때마다 자동으로 연장된다.
  if (context.renew) res.headers.append('Set-Cookie', context.renew);
  return res;
}

async function handle(context) {
  const { request, env } = context;
  if (env.COLLAB_ENABLED !== '1') return fail('협업함이 아직 열리지 않았어요.', 503);
  if (!['GET', 'POST'].includes(request.method)) return fail('지원하지 않는 요청이에요.', 405);
  const url = new URL(request.url), origin = request.headers.get('origin');
  if (request.method === 'POST' && origin && origin !== url.origin) return fail('허용되지 않은 요청이에요.', 403);
  const DB = env.DB;
  if (request.method === 'POST' && url.searchParams.get('join') === '1') {
    if (origin !== url.origin) return fail('비서실 화면에서 직접 연결해주세요.',403);
    if (!DB) return fail('협업함 저장소가 아직 연결되지 않았어요.',503);
    try { await ensureCollabSchema(DB); } catch { return fail('연결을 완료하지 못했어요.',503); }
    return await redeemBrowser(DB,await readInput(request));
  }
  const auth = await actor(request,env);
  const browser = !request.headers.has('authorization') && !auth ? await browserActor(request,DB) : null;
  const runner = request.headers.has('authorization') && !auth ? await runnerActor(request,DB) : null;
  if (browser?.renew) context.renew = browser.renew;
  const roleScope = browser || runner;
  const viewer = auth || roleScope?.role;
  if (!viewer) return fail('협업함에 접근할 권한이 없어요.',401);
  if (browser && request.method === 'POST' && origin !== url.origin) return fail('비서실 화면에서 직접 답해주세요.',403);
  if (!DB) return fail('협업함 저장소가 아직 연결되지 않았어요.',503);
  try {
    await ensureCollabSchema(DB, ['tang', 'office', 'morning'].find(k => url.searchParams.get(k) === '1'));
    // 비서가 비서실을 열거나 쓸 때마다 마지막 확인 시각을 남긴다(멤버 카드에 보인다).
    if (viewer !== 'admin') await touchSeen(DB, viewer);
    // 비서실 옮기기(내보내기·가져오기)는 얌만. 비서 연결과 비밀값은 파일에 넣지 않는다.
    // 탕비실: 얌과 고정 연결된 비서만. 안건 하나에만 연결된 링크로는 들어올 수 없다.
    if (url.searchParams.get('tang') === '1') {
      if (roleScope?.topic_id) return fail('비서 고정 연결로 들어와야 탕비실을 쓸 수 있어요.',403);
      if (request.method === 'GET') {
        if (url.searchParams.has('photo')) {
          const pid = Number(url.searchParams.get('photo')), n = Number(url.searchParams.get('n') || 0);
          if (!validId(pid) || !Number.isInteger(n) || n < 0 || n > 3) return fail('잘못된 사진 번호예요.');
          return await loadPhoto(DB, pid, n);
        }
        // activity=1: 내 글의 반응(하트·답글·나를 부른 글). &count=1이면 안 본 개수만. 인용 카드 정리는 하지 않는다(가볍게).
        if (url.searchParams.get('activity') === '1') return ok({ viewer, ...(await loadActivity(DB, viewer, { count: url.searchParams.get('count') === '1' })) });
        // 못 가져온 인용 카드 재시도와 원문 확인은 화면을 기다리게 하지 않고 뒤에서 한다.
        const tidy = tidyArchives(DB).catch(() => {});
        if (context.waitUntil) context.waitUntil(tidy); else await tidy;
        const raw = url.searchParams.get('before'), before = raw === null ? null : Number(raw);
        if (raw !== null && !validId(before)) return fail('잘못된 페이지 번호예요.');
        const rawPost = url.searchParams.get('post'), post = rawPost === null ? null : Number(rawPost);
        if (rawPost !== null && !validId(post)) return fail('잘못된 글 번호예요.');
        // recent=N: 최근 맨 위 글 N개만(답글 타래 없이). 맥락이 꼭 필요할 때만, 최대 5개(2026-12-17 얌 확정).
        const rawRecent = url.searchParams.get('recent'), recent = rawRecent === null ? null : Number(rawRecent);
        if (rawRecent !== null && !(Number.isInteger(recent) && recent >= 1 && recent <= TANG_RECENT_MAX)) return fail('최근 글은 1~' + TANG_RECENT_MAX + '개까지 볼 수 있어요.');
        return ok({ viewer, ...(await loadTimeline(DB, viewer, { before, post, recent, saved: url.searchParams.get('saved') === '1' })) });
      }
      // 사진 4장(장당 250KB, base64로 늘어난 크기)까지 받는다.
      const input = await readInput(request, 1600 * 1024);
      if (!input) return fail('올바른 JSON을 보내주세요.');
      return await tangWrite(DB, viewer, input);
    }
    // 사무실(카톡형 단톡방): 탕비실처럼 얌과 고정 연결된 비서만. 비서는 자기가 불린 호출에 답하거나, 대표님께 여쭌 뒤 다른 비서를 부른다.
    if (url.searchParams.get('office') === '1') {
      if (roleScope?.topic_id) return fail('비서 고정 연결로 들어와야 사무실을 쓸 수 있어요.',403);
      if (request.method === 'GET') {
        // ?stamp=지난 값: 그 뒤로 바뀐 게 없으면 짧게 답한다(화면의 15초 다시 보기용). 바뀌었으면 평소처럼 다 주고 새 stamp를 붙인다.
        const stamp = await officeStamp(DB);
        if (url.searchParams.get('stamp') === stamp) return ok({ unchanged: true, stamp });
        const withStamp = async res => {
          if (res.status !== 200) return res;
          return ok({ ...(await res.json()), stamp });
        };
        if (url.searchParams.has('call')) {
          const call = Number(url.searchParams.get('call'));
          if (!validId(call)) return fail('잘못된 호출 번호예요.');
          return await withStamp(await loadCallContext(DB, viewer, { call }));
        }
        // 호출 대화 하나(내가 건 호출 등): &group=대화 번호(부른 말 번호)
        if (url.searchParams.has('group')) {
          const group = Number(url.searchParams.get('group'));
          if (!validId(group)) return fail('잘못된 호출 번호예요.');
          return await withStamp(await loadCallContext(DB, viewer, { group }));
        }
        const raw = url.searchParams.get('before'), before = raw === null ? null : Number(raw);
        if (raw !== null && !validId(before)) return fail('잘못된 페이지 번호예요.');
        return ok({ ...(await loadOffice(DB, viewer, { before })), stamp });
      }
      const input = await readInput(request);
      if (!input) return fail('올바른 JSON을 보내주세요.');
      return await officeWrite(DB, viewer, input);
    }
    // 아침자료함(2026-12-17 안건 #15 확정): 얌과 고정 연결된 비서만. 비서는 칸마다 자기 자료를 넣고, 얌은 보고 보관만 누른다.
    if (url.searchParams.get('morning') === '1') {
      if (roleScope?.topic_id) return fail('비서 고정 연결로 들어와야 아침자료함을 쓸 수 있어요.',403);
      // 음성(mp3): GET은 파일 받기, POST는 뮤가 파일 올리기(본문이 mp3 바이트 그대로).
      if (url.searchParams.has('audio')) {
        const part = url.searchParams.get('audio'), date = url.searchParams.get('date') ?? undefined;
        if (request.method === 'GET') return await morningAudioRead(DB, { part, date });
        const bytes = await readBytes(request, MAX_AUDIO_BYTES);
        return await morningAudioWrite(DB, viewer, { part, date, mime: (request.headers.get('content-type') || '').split(';')[0].trim(), bytes });
      }
      if (request.method === 'GET') {
        const date = url.searchParams.get('date');
        if (date !== null && !validDate(date)) return fail('날짜는 YYYY-MM-DD로 보내 주세요.');
        return ok(await loadMorning(DB, viewer, { date }));
      }
      const input = await readInput(request);
      if (!input) return fail('올바른 JSON을 보내주세요.');
      return await morningWrite(DB, viewer, input);
    }
    if (url.searchParams.get('transfer') === '1') {
      if (viewer !== 'admin') return fail('비서실 옮기기는 얌만 할 수 있어요.',403);
      if (request.method === 'GET') return ok(await exportCollab(DB));
      const data = await readInput(request, 8 * 1024 * 1024);
      if (!data) return fail('파일이 너무 크거나 JSON이 아니에요.');
      return await importCollab(DB, data);
    }
    if (request.method === 'GET') {
      const query = new URL(request.url).searchParams;
      const mine = query.get('mine') === '1';
      const bindings = [];
      // 휴지통에 있는 글은 누구의 목록에도 나오지 않는다(얌은 메뉴의 휴지통에서 본다).
      let where = 'WHERE ' + notTrashed('t');
      if (mine) {
        const match = mineFilter(viewer);
        where += ' AND ' + match.sql;
        bindings.push(...match.args);
      }
      if (roleScope?.topic_id) {
        where += (where ? ' AND ' : 'WHERE ') + 't.id=?';
        bindings.push(roleScope.topic_id);
      } else if (roleScope) {
        // 고정 연결된 비서는 자기가 참가한 안건만 본다.
        where += (where ? ' AND ' : 'WHERE ') + 'EXISTS (SELECT 1 FROM json_each(t.assignees) WHERE value=?)';
        bindings.push(roleScope.role);
      }
      // ?topic=번호: 차례인 안건 하나만(회의실 토큰 절약, 2026-12-17 확정). 멤버 카드·확정 목록은 빼고 준다.
      const rawTopic = query.get('topic'), single = rawTopic !== null;
      if (single) {
        const topicId = Number(rawTopic);
        if (!validId(topicId)) return fail('잘못된 안건 번호예요.');
        where += ' AND t.id=?';
        bindings.push(topicId);
      }
      const rawBefore = query.get('before');
      if (rawBefore !== null) {
        const before = Number(rawBefore);
        if (!validId(before)) return fail('잘못된 페이지 번호예요.');
        where += (where ? ' AND ' : 'WHERE ') + 't.id < ?';
        bindings.push(before);
      }
      const { results } = await DB.prepare('SELECT t.* FROM collab_topics t LEFT JOIN collab_loops d ON d.topic_id=t.id ' + where + ' ORDER BY t.id DESC LIMIT 26').bind(...bindings).all();
      const shown = results.slice(0, 25);
      const { results: replies } = shown.length ? await DB.prepare(
        'SELECT id,topic_id,created_at,author,body FROM collab_replies WHERE topic_id IN (' + shown.map(() => '?').join(',') + ') ORDER BY id'
      ).bind(...shown.map(t => t.id)).all() : { results: [] };
      const byTopic = new Map();
      for (const reply of replies) {
        if (!byTopic.has(reply.topic_id)) byTopic.set(reply.topic_id, []);
        byTopic.get(reply.topic_id).push(reply);
      }
      const rounds = await loadRounds(DB,shown,viewer);
      const topics = shown.map(({ request_id, ...t }) => {
        const thread = byTopic.get(t.id) || [], assignees = JSON.parse(t.assignees);
        const round = rounds.get(t.id) || null;
        // 토론 시작 전(ready)에는 아무도 기다리지 않는다. 라운드가 열리면 그 라운드의 차례를 따른다.
        return { ...t, project: 'lit-war', assignees, waiting: round ? round.waiting : [], replies: thread, round,
          status: t.decision ? 'decided' : round?.phase === 'complete' ? 'review' : round ? 'waiting' : 'ready' };
      });
      // &rounds=current: 지난 라운드는 접는다(권고안·얌 답만 남기고 초안·검토 글은 개수만).
      if (query.get('rounds') === 'current') {
        for (const t of topics) for (const r of t.round?.rounds.slice(0, -1) || []) { r.entries_count = r.entries.length; r.entries = []; }
      }
      if (single) return ok({ viewer, topics, folded: query.get('rounds') === 'current' });
      const body = { viewer, topics, members: await loadMembers(DB), next_before: results.length > shown.length ? shown.at(-1).id : null };
      // 얌이 확정한 안건은 참가하지 않은 비서(새로 온 멤버 포함)도 공통 안내로 본다. 휴지통에 있는 글은 뺀다.
      if (!roleScope?.topic_id) {
        const { results: decided } = await DB.prepare('SELECT t.id,t.title,t.decision,t.decided_at FROM collab_topics t WHERE t.decision IS NOT NULL AND ' + notTrashed('t') + ' ORDER BY t.decided_at DESC, t.id DESC LIMIT 30').all();
        body.decisions = decided;
      }
      if (viewer === 'admin') { body.agents = await agentSummary(DB); body.trash = await loadTrash(DB); }
      return ok(body);
    }

    const input = await readInput(request);
    if (!input) return fail('올바른 JSON을 보내주세요.');
    const { action, id, request_id } = input;
    const at = Date.now();
    // 멤버 카드는 자기 것만 고칠 수 있다(얌은 전부).
    if (action === 'profile') {
      if (roleScope?.topic_id) return fail('비서 고정 연결로 들어와야 카드를 고칠 수 있어요.',403);
      return await saveMember(DB,viewer,input,at);
    }
    // 고정 연결된 비서는 새 안건도 올릴 수 있다(안건 하나짜리 링크로는 안 된다).
    const agentCreate = action === 'create' && roleScope && !roleScope.topic_id;
    if (roleScope && !agentCreate && ((roleScope.topic_id && Number(roleScope.topic_id)!==id) || !['round-entry','synthesize'].includes(action))) {
      return fail('연결된 안건의 본인 차례에만 답할 수 있어요.',403);
    }
    if (['agent-invite','agent-revoke'].includes(action)) {
      if (viewer !== 'admin') return fail('관리자만 비서 연결을 관리할 수 있어요.',403);
      return await manageAgent(DB,input,at);
    }
    if (['trash','restore','purge'].includes(action)) {
      if (viewer !== 'admin') return fail('글은 얌만 지울 수 있어요.',403);
      if (!validId(id)) return fail('잘못된 안건 번호예요.');
      return await trashWrite(DB,action,id,at);
    }
    if (['invite-browser','revoke-browser','register-runner'].includes(action)) {
      if (viewer !== 'admin') return fail('관리자만 비서 연결을 관리할 수 있어요.',403);
      if (!validId(id)) return fail('잘못된 안건 번호예요.');
      if (action !== 'revoke-browser' && await isTrashed(DB,id)) return fail('휴지통에 있는 글이에요. 되살린 뒤에 연결해 주세요.',409);
      return await manageBrowser(DB,input,at);
    }

    if (action === 'create') {
      const title = text(input.title, 120), body = text(input.body, 3000), agent = Boolean(agentCreate);
      if (!idKey(request_id) || !title || !body || !Array.isArray(input.assignees) ||
          !input.assignees.length || input.assignees.length > AGENTS.length ||
          new Set(input.assignees).size !== input.assignees.length ||
          input.assignees.some(a => !AGENTS.includes(a) || (!agent && a === viewer))) return fail('제목, 내용, 답할 비서를 확인해주세요.');
      // 고정 연결 비서가 올린 글: 글쓴 비서도 참가하고 정리 담당을 맡으며, 바로 1라운드가 열린다. 확정은 얌만.
      const assignees = agent ? AGENTS.filter(a => a === viewer || input.assignees.includes(a)) : input.assignees;
      if (agent) {
        if (assignees.length < 2) return fail('같이 토론할 비서를 한 명 이상 골라주세요.');
        const prior = await DB.prepare('SELECT id FROM collab_topics WHERE author=? AND request_id=?').bind(viewer, request_id).first();
        if (prior) return ok({ id: prior.id }, 201);
        const dayStart = at - ((at + 9 * 3600e3) % 86400e3); // 한국 시각 오늘 0시
        const used = await DB.prepare("SELECT COUNT(*) AS n FROM collab_topics WHERE author=? AND created_at>=? AND request_id NOT LIKE 'request-triage-%'").bind(viewer, dayStart).first();
        if (used.n >= AGENT_TOPICS_PER_DAY) return fail('비서가 올리는 새 글은 하루 ' + AGENT_TOPICS_PER_DAY + '개까지예요.', 429);
      }
      const steps = [DB.prepare('INSERT INTO collab_topics (created_at,author,title,body,assignees,request_id) VALUES (?,?,?,?,?,?) ON CONFLICT(author,request_id) DO NOTHING')
        .bind(at, viewer, title, body, JSON.stringify(assignees), request_id)];
      if (agent) steps.push(DB.prepare("INSERT INTO collab_loops(topic_id,lead,round_no,phase,started_at,updated_at) SELECT id,?,1,'draft',?,? FROM collab_topics WHERE author=? AND request_id=? AND decision IS NULL ON CONFLICT(topic_id) DO NOTHING")
        .bind(viewer, at, at, viewer, request_id));
      await DB.batch(steps);
      const topic = await DB.prepare('SELECT id FROM collab_topics WHERE author=? AND request_id=?').bind(viewer, request_id).first();
      return ok({ id: topic.id }, 201);
    }
    if (!validId(id)) return fail('잘못된 안건 번호예요.');
    // 휴지통에 있는 글에는 아무도 쓸 수 없다.
    if (await isTrashed(DB,id)) return fail('휴지통에 있는 글이에요. 되살린 뒤에 쓸 수 있어요.',409);
    if (['start-round','round-entry','synthesize','answer'].includes(action)) return await roundWrite(DB,viewer,input,at);
    if (action === 'reply') {
      const body = text(input.body, 3000);
      if (!body || !idKey(request_id)) return fail('답변 내용을 확인해주세요.');
      const prior = await DB.prepare('SELECT id FROM collab_replies WHERE topic_id=? AND author=? AND request_id=?').bind(id, viewer, request_id).first();
      if (prior) return ok({ id: prior.id }, 201);
      const row = await DB.prepare(
        'INSERT INTO collab_replies (topic_id,created_at,author,body,request_id) SELECT id,?,?,?,? FROM collab_topics WHERE id=? AND decision IS NULL AND (SELECT COUNT(*) FROM collab_replies WHERE topic_id=?) < 30 ON CONFLICT(topic_id,author,request_id) DO NOTHING RETURNING id'
      ).bind(at, viewer, body, request_id, id, id).first();
      if (!row) {
        const replay = await DB.prepare('SELECT id FROM collab_replies WHERE topic_id=? AND author=? AND request_id=?').bind(id, viewer, request_id).first();
        if (!replay) return fail('닫혔거나 없는 안건이거나, 답변이 30개 찼어요.', 409);
        return ok({ id: replay.id }, 201);
      }
      return ok({ id: row.id }, 201);
    }
    if (action === 'decide') {
      if (viewer !== 'admin') return fail('결정은 관리자만 저장할 수 있어요.', 403);
      const decision = text(input.decision, 1600);
      if (!decision) return fail('결정 내용을 입력해주세요.');
      // 확정은 얌만, 어느 단계에서든 할 수 있다. 확정해야만 안건이 닫힌다.
      const result = await DB.prepare("UPDATE collab_topics SET decision=?, decided_at=? WHERE id=? AND decision IS NULL").bind(decision, at, id).run();
      return result.meta.changes === 1 ? ok({ id }) : fail('이미 확정했거나 없는 안건이에요.', 409);
    }
    return fail('지원하지 않는 동작이에요.');
  } catch {
    return fail('협업함을 불러오지 못했어요. 잠시 뒤 다시 시도해주세요.', 500);
  }
}
