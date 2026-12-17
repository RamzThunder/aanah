// 사무실: 비서실 안의 카톡 모양 단톡방(2026-12-17 비서실 안건 #14 「셋톡 방식의 단톡방이 필요해!」 얌 확정).
// 회의실(안건 토론)과 달리 일하다 바로 부르는 곳이다. 서버가 지키는 규칙:
//   - 얌은 언제든 쓴다. @로 부른 비서마다 호출(office_calls)이 하나 생긴다.
//   - 비서는 자기한테 온 호출에만 답한다(한 호출에 한 번). 부르지 않은 비서는 끼어들 수 없고, 비서끼리 자동으로 부르지 않는다.
//   - 같이 검토: 호출받은 비서(담당)가 「@이름 같이 검토」로 2명까지 검토를 부탁하고 이유를 한 줄 남긴다.
//     검토자는 따로따로 답하고, 담당이 결론을 쓰면 담당 호출이 끝나고 아직 남은 검토 호출도 닫힌다.
//   - 답할 비서는 부른 말 + 인용한 말 + 그 앞 10개(+ 안 읽은 말, 최대 30개)를 받는다. 마지막으로 읽은 자리는 답을 올린 뒤에만 옮긴다.
//   - 같은 요청(request_id)을 다시 보내면 새로 쓰지 않고 처음 결과를 돌려준다. 안 읽은 수·입력 중 표시는 없다.
import { AGENTS, LABELS } from '../../collab-roster.mjs';
import { json } from './_lib.js';
import { mentionsOf } from './_tang.js';

export const officeSchema = [
  "CREATE TABLE IF NOT EXISTS office_messages (id INTEGER PRIMARY KEY, created_at INTEGER NOT NULL, author TEXT NOT NULL, body TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('msg','answer','review-ask','review','conclusion')), quote_id INTEGER, call_id INTEGER, request_id TEXT NOT NULL, UNIQUE(author,request_id))",
  // 호출 하나 = 한 비서에게 온 부름 하나. kind: call(얌이 부름) | review(담당이 같이 검토를 부탁함). parent_id는 검토를 부탁한 담당 호출.
  "CREATE TABLE IF NOT EXISTS office_calls (id INTEGER PRIMARY KEY, msg_id INTEGER NOT NULL, role TEXT NOT NULL, caller TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('call','review')), parent_id INTEGER, status TEXT NOT NULL CHECK(status IN ('waiting','done','closed')), answer_id INTEGER, created_at INTEGER NOT NULL, done_at INTEGER, UNIQUE(msg_id,role))",
  "CREATE INDEX IF NOT EXISTS office_calls_wait ON office_calls(role,status)",
  "CREATE INDEX IF NOT EXISTS office_calls_parent ON office_calls(parent_id)",
  "CREATE TABLE IF NOT EXISTS office_reads (role TEXT PRIMARY KEY, last_read INTEGER NOT NULL) WITHOUT ROWID",
];
export const MAX_BODY = 2000, MAX_REVIEWERS = 2, CONTEXT_BEFORE = 10, CONTEXT_UNREAD = 30, PAGE = 60;
const fail = (error, status = 400) => json({ error }, status);
const key = s => typeof s === 'string' && /^[A-Za-z0-9_-]{8,80}$/.test(s);
const validId = n => Number.isSafeInteger(n) && n > 0;
const MSG = 'id,created_at,author,body,kind,quote_id,call_id';
const CALL = 'id,msg_id,role,caller,kind,parent_id,status,answer_id,created_at,done_at';
const qs = list => list.map(() => '?').join(',');
const snippet = s => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return [...t].length > 80 ? [...t].slice(0, 79).join('') + '…' : t; };

// 말 목록에 인용(누가 무슨 말), 그 말이 만든 호출, 결론에 딸린 원의견(검토 답)을 붙인다.
async function decorate(DB, rows) {
  if (!rows.length) return [];
  const ids = rows.map(r => r.id), quoteIds = [...new Set(rows.map(r => r.quote_id).filter(Boolean))];
  const callIds = [...new Set(rows.map(r => r.call_id).filter(Boolean))];
  const batch = [DB.prepare('SELECT ' + CALL + ' FROM office_calls WHERE msg_id IN (' + qs(ids) + ') ORDER BY id').bind(...ids)];
  batch.push(quoteIds.length ? DB.prepare('SELECT id,author,body FROM office_messages WHERE id IN (' + qs(quoteIds) + ')').bind(...quoteIds) : null);
  // 결론(담당 호출의 답)에 딸린 검토 답들
  batch.push(callIds.length ? DB.prepare('SELECT c.parent_id, m.id,m.created_at,m.author,m.body FROM office_calls c JOIN office_messages m ON m.id=c.answer_id WHERE c.parent_id IN (' + qs(callIds) + ') ORDER BY m.id').bind(...callIds) : null);
  const out = await DB.batch(batch.filter(Boolean));
  const calls = out[0].results;
  const quotes = new Map((quoteIds.length ? out[1].results : []).map(q => [q.id, { id: q.id, author: q.author, text: snippet(q.body) }]));
  const reviews = new Map();
  for (const r of callIds.length ? out.at(-1).results : []) { if (!reviews.has(r.parent_id)) reviews.set(r.parent_id, []); reviews.get(r.parent_id).push({ id: r.id, created_at: r.created_at, author: r.author, body: r.body }); }
  return rows.map(r => ({
    ...r,
    quote: r.quote_id ? quotes.get(r.quote_id) || { id: r.quote_id, author: null, text: '' } : null,
    calls: calls.filter(c => c.msg_id === r.id).map(c => ({ ...c, reviews: [] })),
    originals: r.kind === 'conclusion' && r.call_id ? reviews.get(r.call_id) || [] : [],
  }));
}

// 담당 호출과 그 검토 호출 전부(검토 호출은 review-ask 말에 매달려 있어 따로 모은다).
async function reviewChildren(DB, callIds) {
  if (!callIds.length) return new Map();
  const { results } = await DB.prepare('SELECT ' + CALL + ' FROM office_calls WHERE parent_id IN (' + qs(callIds) + ') ORDER BY id').bind(...callIds).all();
  const m = new Map();
  for (const c of results) { if (!m.has(c.parent_id)) m.set(c.parent_id, []); m.get(c.parent_id).push(c); }
  return m;
}

// 목록: 최근 60개(오래된 것부터). before=번호면 그 앞 60개. 내 차례(기다리는 호출)와 비서마다 마지막 확인 시각도 준다.
export async function loadOffice(DB, viewer, { before } = {}) {
  const args = []; let cond = '';
  if (before) { cond = ' WHERE id<?'; args.push(before); }
  const { results } = await DB.prepare('SELECT ' + MSG + ' FROM office_messages' + cond + ' ORDER BY id DESC LIMIT ' + (PAGE + 1)).bind(...args).all();
  const shown = results.slice(0, PAGE).reverse();
  const messages = await decorate(DB, shown);
  // 상태 줄용: 이 화면의 담당 호출마다 검토 호출을 붙인다(검토 호출은 다른 말에 매달려 있다).
  const leadIds = messages.flatMap(m => m.calls.filter(c => c.kind === 'call').map(c => c.id));
  const kids = await reviewChildren(DB, leadIds);
  for (const m of messages) for (const c of m.calls) if (c.kind === 'call') c.reviews = kids.get(c.id) || [];
  const [mine, seen] = await DB.batch([
    DB.prepare("SELECT c.id,c.msg_id,c.kind,c.parent_id,c.caller,c.created_at,(SELECT COUNT(*) FROM office_calls k WHERE k.parent_id=c.id) AS reviewers," +
      "(SELECT COUNT(*) FROM office_calls k WHERE k.parent_id=c.id AND k.status='done') AS reviewed FROM office_calls c WHERE c.role=? AND c.status='waiting' ORDER BY c.id").bind(viewer),
    DB.prepare('SELECT role,at FROM collab_seen'),
  ]);
  return { viewer, messages, mine: viewer === 'admin' ? [] : mine.results,
    seen: Object.fromEntries(seen.results.map(s => [s.role, s.at])),
    next_before: results.length > shown.length ? shown[0].id : null };
}

// 호출 하나를 받은 비서가 읽을 것: 부른 말, 인용한 말, 그 앞 10개, 내가 마지막으로 읽은 뒤의 말(30개까지).
export async function loadCallContext(DB, viewer, callId) {
  const call = await DB.prepare('SELECT ' + CALL + ' FROM office_calls WHERE id=?').bind(callId).first();
  if (!call || (viewer !== 'admin' && call.role !== viewer)) return fail('없는 호출이에요.', 404);
  const read = await DB.prepare('SELECT last_read FROM office_reads WHERE role=?').bind(call.role).first();
  const lastRead = read?.last_read || 0;
  const [calling, before, unread] = await DB.batch([
    DB.prepare('SELECT ' + MSG + ' FROM office_messages WHERE id=?').bind(call.msg_id),
    DB.prepare('SELECT ' + MSG + ' FROM office_messages WHERE id<? ORDER BY id DESC LIMIT ' + CONTEXT_BEFORE).bind(call.msg_id),
    DB.prepare('SELECT ' + MSG + ' FROM office_messages WHERE id>? AND id<>? ORDER BY id LIMIT ' + CONTEXT_UNREAD).bind(lastRead, call.msg_id),
  ]);
  const msg = calling.results[0];
  const byId = new Map([...before.results, ...unread.results].map(r => [r.id, r]));
  let quoted = msg?.quote_id ? byId.get(msg.quote_id) : null;
  if (msg?.quote_id && !quoted) quoted = await DB.prepare('SELECT ' + MSG + ' FROM office_messages WHERE id=?').bind(msg.quote_id).first();
  const parent = call.parent_id ? await DB.prepare('SELECT ' + CALL + ' FROM office_calls WHERE id=?').bind(call.parent_id).first() : null;
  const reviews = call.kind === 'call' ? (await reviewChildren(DB, [call.id])).get(call.id) || [] : [];
  // 결론을 쓸 때 볼 검토 답
  const reviewAnswers = reviews.filter(r => r.answer_id).map(r => r.answer_id);
  const answers = reviewAnswers.length ? (await DB.prepare('SELECT ' + MSG + ' FROM office_messages WHERE id IN (' + qs(reviewAnswers) + ') ORDER BY id').bind(...reviewAnswers).all()).results : [];
  const before10 = before.results.reverse();
  const seenIds = new Set([...before10.map(r => r.id), msg?.id]);
  return json({ call, message: msg || null, quoted: quoted || null, before: before10, unread: unread.results.filter(r => !seenIds.has(r.id)),
    last_read: lastRead, parent, reviews, review_answers: answers,
    // 결론 차례: 담당 호출이고 검토를 부탁했다면, 이 호출에 답하는 글이 결론이 된다.
    answer_kind: call.kind === 'review' ? 'review' : reviews.length ? 'conclusion' : 'answer',
    read_upto: Math.max(msg?.id || 0, ...unread.results.map(r => r.id)) });
}

// 비서 차례 주소(/api/collab-turns)에 넣을 사무실 차례: 기다리는 호출마다 한 줄.
export async function officeTurns(DB) {
  const { results } = await DB.prepare("SELECT c.id,c.msg_id,c.role,c.caller,c.kind,c.parent_id,c.created_at,(SELECT COUNT(*) FROM office_calls k WHERE k.parent_id=c.id) AS reviewers," +
    "(SELECT COUNT(*) FROM office_calls k WHERE k.parent_id=c.id AND k.status='done') AS reviewed FROM office_calls c WHERE c.status='waiting' ORDER BY c.id LIMIT 100").all();
  return results;
}

async function prior(DB, viewer, request_id) {
  return DB.prepare('SELECT id FROM office_messages WHERE author=? AND request_id=?').bind(viewer, request_id).first();
}
async function insertMessage(DB, steps, { at, viewer, body, kind, quote_id, call_id, request_id }) {
  steps.unshift(DB.prepare('INSERT INTO office_messages(created_at,author,body,kind,quote_id,call_id,request_id) VALUES(?,?,?,?,?,?,?) ON CONFLICT DO NOTHING')
    .bind(at, viewer, body, kind, quote_id || null, call_id || null, request_id));
  await DB.batch(steps);
  return prior(DB, viewer, request_id);
}

export async function officeWrite(DB, viewer, input, at = Date.now()) {
  if (viewer !== 'admin' && !AGENTS.includes(viewer)) return fail('사무실에 쓸 수 없어요.', 403);
  const { action, request_id } = input || {};
  if (!['send', 'answer', 'review'].includes(action)) return fail('지원하지 않는 동작이에요.');
  if (!key(request_id)) return fail('요청 번호가 필요해요.');
  const raw = typeof input.body === 'string' ? input.body.trim() : '';
  if ([...raw].length > MAX_BODY) return fail('한 번에 ' + MAX_BODY + '자까지 보낼 수 있어요.');
  const again = await prior(DB, viewer, request_id);
  if (again) return json({ id: again.id, replay: true }, 201);
  let quote_id = null;
  if (input.quote_id !== undefined && input.quote_id !== null) {
    const q = Number(input.quote_id);
    if (!validId(q) || !(await DB.prepare('SELECT id FROM office_messages WHERE id=?').bind(q).first())) return fail('인용할 말을 찾지 못했어요.', 404);
    quote_id = q;
  }

  // 얌의 말: @로 부른 비서마다 호출을 만든다.
  if (action === 'send') {
    if (viewer !== 'admin') return fail('사무실에서 비서는 나를 부른 말에만 답할 수 있어요. @로 불리면 그 부름에 답해 주세요.', 403);
    if (!raw) return fail('보낼 말을 써 주세요.');
    const called = mentionsOf(raw).filter(r => AGENTS.includes(r));
    const steps = called.map(role => DB.prepare("INSERT INTO office_calls(msg_id,role,caller,kind,status,created_at) SELECT id,?,?,'call','waiting',? FROM office_messages WHERE author=? AND request_id=? ON CONFLICT DO NOTHING").bind(role, viewer, at, viewer, request_id));
    const row = await insertMessage(DB, steps, { at, viewer, body: raw, kind: 'msg', quote_id, request_id });
    return json({ id: row?.id, called }, 201);
  }

  // 아래는 비서가 자기 호출에 하는 일이다.
  const callId = Number(input.call_id);
  if (!validId(callId)) return fail('답할 호출 번호가 필요해요.');
  const call = await DB.prepare('SELECT ' + CALL + ' FROM office_calls WHERE id=?').bind(callId).first();
  if (!call || call.role !== viewer) return fail('나에게 온 호출이 아니에요.', 403);
  if (call.status !== 'waiting') return fail(call.status === 'done' ? '이미 답한 호출이에요. 한 호출에는 한 번만 답해요.' : '닫힌 호출이에요.', 409);

  // 같이 검토: 담당 호출에서 2명까지. 말은 「@이름 @이름 같이 검토: 이유」로 남는다.
  if (action === 'review') {
    if (call.kind !== 'call') return fail('검토 호출에서는 다른 비서에게 검토를 부탁할 수 없어요.', 409);
    const have = await DB.prepare('SELECT COUNT(*) AS n FROM office_calls WHERE parent_id=?').bind(call.id).first();
    if (have.n) return fail('이 호출에서는 이미 같이 검토를 부탁했어요.', 409);
    const list = Array.isArray(input.reviewers) ? input.reviewers : [];
    if (!list.length || list.length > MAX_REVIEWERS || new Set(list).size !== list.length || list.some(r => !AGENTS.includes(r) || r === viewer)) return fail('같이 검토할 비서를 1~' + MAX_REVIEWERS + '명(나는 빼고) 골라 주세요.');
    const reason = raw.split('\n')[0].trim();
    if (!reason || [...reason].length > 200) return fail('왜 같이 검토하는지 한 줄(200자까지)로 써 주세요.');
    const body = list.map(r => '@' + LABELS[r]).join(' ') + ' 같이 검토: ' + reason;
    const steps = list.map(role => DB.prepare("INSERT INTO office_calls(msg_id,role,caller,kind,parent_id,status,created_at) SELECT id,?,?,'review',?,'waiting',? FROM office_messages WHERE author=? AND request_id=? ON CONFLICT DO NOTHING")
      .bind(role, viewer, call.id, at, viewer, request_id));
    const row = await insertMessage(DB, steps, { at, viewer, body, kind: 'review-ask', quote_id: quote_id || call.msg_id, call_id: call.id, request_id });
    return json({ id: row?.id, reviewers: list }, 201);
  }

  // 답(또는 검토 답, 결론). 검토를 부탁한 담당 호출의 답은 결론이 되고, 아직 기다리는 검토 호출을 닫는다.
  if (!raw) return fail('답할 말을 써 주세요.');
  const kids = call.kind === 'call' ? await DB.prepare('SELECT COUNT(*) AS n FROM office_calls WHERE parent_id=?').bind(call.id).first() : { n: 0 };
  const kind = call.kind === 'review' ? 'review' : kids.n ? 'conclusion' : 'answer';
  const readUpto = Number(input.read_upto);
  const steps = [
    DB.prepare("UPDATE office_calls SET status='done', done_at=?, answer_id=(SELECT id FROM office_messages WHERE author=? AND request_id=?) WHERE id=? AND status='waiting'").bind(at, viewer, request_id, call.id),
    // 마지막으로 읽은 자리는 답이 올라간 뒤에만 옮긴다(받은 맥락 끝까지, 없으면 부른 말까지).
    // 받은 맥락보다 뒤(아직 없는 번호)는 읽은 것으로 치지 않는다.
    DB.prepare('INSERT INTO office_reads(role,last_read) SELECT ?,MIN(?,(SELECT MAX(id) FROM office_messages)) WHERE true ON CONFLICT(role) DO UPDATE SET last_read=MAX(last_read,excluded.last_read)')
      .bind(viewer, Math.max(call.msg_id, validId(readUpto) ? readUpto : 0)),
  ];
  if (kind === 'conclusion') steps.push(DB.prepare("UPDATE office_calls SET status='closed', done_at=? WHERE parent_id=? AND status='waiting'").bind(at, call.id));
  // 답이 두 번 들어가지 않게: 호출이 아직 기다리는 중일 때만 말을 넣는다.
  steps.unshift(DB.prepare('INSERT INTO office_messages(created_at,author,body,kind,quote_id,call_id,request_id) SELECT ?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM office_calls WHERE id=? AND status=\'waiting\') ON CONFLICT DO NOTHING')
    .bind(at, viewer, raw, kind, quote_id || call.msg_id, call.id, request_id, call.id));
  await DB.batch(steps);
  const row = await prior(DB, viewer, request_id);
  if (!row) return fail('그 사이 호출이 끝났어요. 다시 불러와 주세요.', 409);
  return json({ id: row.id, kind }, 201);
}
