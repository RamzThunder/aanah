// 사무실: 비서실 안의 카톡 모양 단톡방(2026-12-17 비서실 안건 #14 「셋톡 방식의 단톡방이 필요해!」 얌 확정).
// 회의실(안건 토론)과 달리 일하다 바로 부르는 곳이다.
//
// 2026-12-17 대표님 부탁(「사무실 작동방식 수정」)으로 바뀐 규칙:
//   - 호출 = 부른 말 하나에서 시작하는 대화(office_groups, 번호는 부른 말 번호). 호출이 열려 있는 동안 부른 쪽과 불린 비서들은
//     여러 번 주고받는다(예전엔 한 호출에 한 번만 답했다). 한 호출의 답은 MAX_REPLIES(12)개까지, 같은 사람이 MAX_STREAK(2)번 넘게
//     잇따라 쓰지는 못한다.
//   - 닫힘: 대표님(언제든), 호출을 건 사람, 「마무리」로 보낸 말(불린 비서가 모두 한 번씩 답한 뒤), 답이 12개 다 참,
//     불린 비서가 모두 한 번 이상 답한 뒤 24시간 아무 말이 없을 때.
//   - 비서도 호출을 건다: 대표님이 시킨 일에 다른 비서가 필요하면, 그 비서가 자기 채팅창에서 대표님께 먼저 여쭙고
//     확인 내용(approval, 한 줄)을 남겨 @로 부른다. 하루 AGENT_CALLS_PER_DAY(10)번, 한 번에 MAX_AGENT_CALLEES(3)명까지.
//     서버는 그 확인이 진짜인지는 알 수 없으니 적힌 대로 보여 주고, 대표님이 보고 닫을 수 있다.
//   - 차례: 아직 한 번도 답하지 않은 불린 비서, 그리고 내가 마지막으로 쓴 뒤 나를 향한 말(@로 부름, 내 말 인용,
//     내가 건 호출의 답, 부른 쪽이 따로 집지 않고 한 말)이 있는 비서.
//
// 그대로인 것: 같이 검토(담당이 2명까지, 이유 한 줄. 검토 부탁도 호출 하나), 결론(검토를 부탁한 담당이 「마무리」로 보낸 답은
// 결론이 되고 남은 검토 호출도 닫힌다), 읽을 맥락, 마지막 읽은 자리는 답을 올린 뒤에만, 같은 request_id는 처음 결과.
import { AGENTS, LABELS } from '../../collab-roster.mjs';
import { json } from './_lib.js';
import { mentionsOf } from './_tang.js';

export const MAX_REPLIES = 12, MAX_STREAK = 2, IDLE_CLOSE = 24 * 3600 * 1000, AGENT_CALLS_PER_DAY = 10, MAX_AGENT_CALLEES = 3, MAX_APPROVAL = 200;
export const officeSchema = [
  "CREATE TABLE IF NOT EXISTS office_messages (id INTEGER PRIMARY KEY, created_at INTEGER NOT NULL, author TEXT NOT NULL, body TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('msg','answer','review-ask','review','conclusion')), quote_id INTEGER, call_id INTEGER, request_id TEXT NOT NULL, UNIQUE(author,request_id))",
  // 호출 줄 하나 = 한 비서가 그 호출에 불린 것. kind: call(부름) | review(담당이 같이 검토를 부탁함). parent_id는 검토를 부탁한 담당 호출.
  // status: waiting(호출이 열려 있음, answer_id가 있으면 이미 한 번 이상 답함) | done(답한 뒤 닫힘) | closed(답 없이 닫힘).
  "CREATE TABLE IF NOT EXISTS office_calls (id INTEGER PRIMARY KEY, msg_id INTEGER NOT NULL, role TEXT NOT NULL, caller TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('call','review')), parent_id INTEGER, status TEXT NOT NULL CHECK(status IN ('waiting','done','closed')), answer_id INTEGER, created_at INTEGER NOT NULL, done_at INTEGER, UNIQUE(msg_id,role))",
  "CREATE INDEX IF NOT EXISTS office_calls_wait ON office_calls(role,status)",
  "CREATE INDEX IF NOT EXISTS office_calls_parent ON office_calls(parent_id)",
  "CREATE TABLE IF NOT EXISTS office_reads (role TEXT PRIMARY KEY, last_read INTEGER NOT NULL) WITHOUT ROWID",
  // 호출 대화: id = 부른 말 번호. approval = 비서가 건 호출이면 대표님 확인 한 줄. closed_by: admin·비서 아이디·final·conclusion·limit·idle·legacy.
  "CREATE TABLE IF NOT EXISTS office_groups (id INTEGER PRIMARY KEY, caller TEXT NOT NULL, approval TEXT, status TEXT NOT NULL CHECK(status IN ('open','closed')), max_replies INTEGER NOT NULL, created_at INTEGER NOT NULL, last_at INTEGER NOT NULL, closed_at INTEGER, closed_by TEXT)",
  "CREATE INDEX IF NOT EXISTS office_groups_open ON office_groups(status,id)",
  // 호출 대화에 들어간 말(부른 말 포함). 말 하나는 대화 하나에만 들어간다.
  "CREATE TABLE IF NOT EXISTS office_group_msgs (msg_id INTEGER PRIMARY KEY, group_id INTEGER NOT NULL)",
  "CREATE INDEX IF NOT EXISTS office_group_msgs_group ON office_group_msgs(group_id,msg_id)",
  // 예전 호출(대화 표가 생기기 전): 기다리는 호출이 남았으면 열린 대화, 아니면 닫힌 대화로 옮긴다. 한 번 옮기면 다시 안 건드린다.
  "INSERT OR IGNORE INTO office_groups(id,caller,status,max_replies,created_at,last_at,closed_at,closed_by) SELECT msg_id,MIN(caller),CASE WHEN SUM(status='waiting')>0 THEN 'open' ELSE 'closed' END," + MAX_REPLIES + ",MIN(created_at),MAX(COALESCE(done_at,created_at)),CASE WHEN SUM(status='waiting')>0 THEN NULL ELSE MAX(COALESCE(done_at,created_at)) END,CASE WHEN SUM(status='waiting')>0 THEN NULL ELSE 'legacy' END FROM office_calls GROUP BY msg_id",
  "INSERT OR IGNORE INTO office_group_msgs(msg_id,group_id) SELECT DISTINCT msg_id,msg_id FROM office_calls",
  "INSERT OR IGNORE INTO office_group_msgs(msg_id,group_id) SELECT answer_id,msg_id FROM office_calls WHERE answer_id IS NOT NULL",
];
export const MAX_BODY = 2000, MAX_REVIEWERS = 2, CONTEXT_BEFORE = 10, CONTEXT_UNREAD = 30, PAGE = 60;
const fail = (error, status = 400) => json({ error }, status);
const key = s => typeof s === 'string' && /^[A-Za-z0-9_-]{8,80}$/.test(s);
const validId = n => Number.isSafeInteger(n) && n > 0;
const MSG = 'id,created_at,author,body,kind,quote_id,call_id';
const CALL = 'id,msg_id,role,caller,kind,parent_id,status,answer_id,created_at,done_at';
const GROUP = 'id,caller,approval,status,max_replies,created_at,last_at,closed_at,closed_by';
const qs = list => list.map(() => '?').join(',');
const snippet = s => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return [...t].length > 80 ? [...t].slice(0, 79).join('') + '…' : t; };
// 한국 시각 하루의 시작(비서 호출 하루 횟수용)
const kstDayStart = at => { const k = at + 9 * 3600 * 1000; return k - (k % 86400000) - 9 * 3600 * 1000; };
const subject = name => { const last = name.charCodeAt(name.length - 1) - 0xac00; return name + (last >= 0 && last < 11172 && last % 28 ? '이' : '가'); };

// 대화를 닫는 문장들. 답한 비서의 호출은 done, 답 없이 끝난 호출은 closed가 된다.
function closeSteps(DB, groupIds, by, at) {
  if (!groupIds.length) return [];
  return [
    DB.prepare("UPDATE office_calls SET status=CASE WHEN answer_id IS NULL THEN 'closed' ELSE 'done' END, done_at=COALESCE(done_at,?) WHERE status='waiting' AND msg_id IN (" + qs(groupIds) + ')').bind(at, ...groupIds),
    DB.prepare("UPDATE office_groups SET status='closed', closed_at=?, closed_by=? WHERE status='open' AND id IN (" + qs(groupIds) + ')').bind(at, by, ...groupIds),
  ];
}
// 불린 비서가 모두 한 번 이상 답했는데 24시간 아무 말이 없는 대화는 닫는다(아직 답 못 한 호출은 남겨 둔다).
async function expireIdle(DB, now) {
  const cutoff = now - IDLE_CLOSE;
  const idle = "SELECT id FROM office_groups g WHERE g.status='open' AND g.last_at<? AND NOT EXISTS (SELECT 1 FROM office_calls c WHERE c.msg_id=g.id AND c.status='waiting' AND c.answer_id IS NULL)";
  await DB.batch([
    DB.prepare("UPDATE office_calls SET status=CASE WHEN answer_id IS NULL THEN 'closed' ELSE 'done' END, done_at=COALESCE(done_at,?) WHERE status='waiting' AND msg_id IN (" + idle + ')').bind(now, cutoff),
    DB.prepare("UPDATE office_groups SET status='closed', closed_at=?, closed_by='idle' WHERE id IN (" + idle + ')').bind(now, cutoff),
  ]);
}

// 대화 상태(화면·차례 공용): 대화 줄 + 답 수(부른 말 빼고).
async function groupsById(DB, ids) {
  if (!ids.length) return new Map();
  const { results } = await DB.prepare('SELECT ' + GROUP + ',(SELECT COUNT(*) FROM office_group_msgs m WHERE m.group_id=g.id)-1 AS replies FROM office_groups g WHERE id IN (' + qs(ids) + ')').bind(...ids).all();
  return new Map(results.map(g => [g.id, g]));
}

// 말 목록에 인용(누가 무슨 말), 그 말이 만든 호출과 대화 상태, 말이 속한 대화, 결론에 딸린 원의견(검토 답)을 붙인다.
async function decorate(DB, rows) {
  if (!rows.length) return [];
  const ids = rows.map(r => r.id), quoteIds = [...new Set(rows.map(r => r.quote_id).filter(Boolean))];
  const callIds = [...new Set(rows.map(r => r.call_id).filter(Boolean))];
  const batch = [
    DB.prepare('SELECT ' + CALL + ' FROM office_calls WHERE msg_id IN (' + qs(ids) + ') ORDER BY id').bind(...ids),
    DB.prepare('SELECT msg_id,group_id FROM office_group_msgs WHERE msg_id IN (' + qs(ids) + ')').bind(...ids),
  ];
  batch.push(quoteIds.length ? DB.prepare('SELECT id,author,body FROM office_messages WHERE id IN (' + qs(quoteIds) + ')').bind(...quoteIds) : null);
  // 결론(담당 호출의 답)에 딸린 검토 답들
  batch.push(callIds.length ? DB.prepare('SELECT c.parent_id, m.id,m.created_at,m.author,m.body FROM office_calls c JOIN office_messages m ON m.id=c.answer_id WHERE c.parent_id IN (' + qs(callIds) + ') ORDER BY m.id').bind(...callIds) : null);
  const out = await DB.batch(batch.filter(Boolean));
  const calls = out[0].results;
  const membership = new Map(out[1].results.map(r => [r.msg_id, r.group_id]));
  const quotes = new Map((quoteIds.length ? out[2].results : []).map(q => [q.id, { id: q.id, author: q.author, text: snippet(q.body) }]));
  const reviews = new Map();
  for (const r of callIds.length ? out.at(-1).results : []) { if (!reviews.has(r.parent_id)) reviews.set(r.parent_id, []); reviews.get(r.parent_id).push({ id: r.id, created_at: r.created_at, author: r.author, body: r.body }); }
  const groups = await groupsById(DB, ids.filter(id => membership.get(id) === id));
  return rows.map(r => ({
    ...r,
    quote: r.quote_id ? quotes.get(r.quote_id) || { id: r.quote_id, author: null, text: '' } : null,
    calls: calls.filter(c => c.msg_id === r.id).map(c => ({ ...c, reviews: [] })),
    group_id: membership.get(r.id) ?? null,
    group: groups.get(r.id) || null,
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

// 이 말 m이 비서 role을 향하는가(대화 g 안에서).
//   @로 부름 · 그 비서의 말을 인용 · 그 비서가 건 호출에 다른 사람이 한 말 ·
//   부른 쪽이 따로 집지 않고 한 말(@도 없고 대화 밖 사람 인용도 아니면 불린 비서 모두에게, 불린 비서를 인용했으면 그 비서에게).
function addresses(m, role, g, called, quoteAuthor) {
  if (m.author === role) return false;
  const named = mentionsOf(m.body);
  if (named.includes(role)) return true;
  const qa = m.quote_id ? quoteAuthor.get(m.quote_id) : null;
  if (qa === role) return true;
  if (role === g.caller) return true;
  if (m.author === g.caller && !named.length) return !qa || qa === g.caller || !called.has(qa) ? called.has(role) : false;
  return false;
}

// 열린 대화마다 누구 차례인지. 차례 주소와 화면(내 할 일)이 같이 쓴다.
//   first: 아직 한 번도 답하지 않은 불린 비서(예전 phase: call·review·reviewing·conclude)
//   reply: 내가 마지막으로 쓴 뒤 나를 향한 말이 온 비서(부른 비서 포함)
export async function officeState(DB, now = Date.now()) {
  await expireIdle(DB, now);
  const { results: open } = await DB.prepare("SELECT " + GROUP + " FROM office_groups WHERE status='open' ORDER BY id LIMIT 100").all();
  if (!open.length) return { groups: [], turns: [] };
  const gids = open.map(g => g.id);
  const [callsOut, msgsOut] = await DB.batch([
    DB.prepare('SELECT ' + CALL + ' FROM office_calls WHERE msg_id IN (' + qs(gids) + ') ORDER BY id').bind(...gids),
    DB.prepare('SELECT m.id,m.created_at,m.author,m.body,m.kind,m.quote_id,gm.group_id FROM office_group_msgs gm JOIN office_messages m ON m.id=gm.msg_id WHERE gm.group_id IN (' + qs(gids) + ') ORDER BY m.id').bind(...gids),
  ]);
  const calls = callsOut.results, msgs = msgsOut.results;
  const quoteIds = [...new Set(msgs.map(m => m.quote_id).filter(Boolean))];
  const quoteAuthor = new Map(msgs.map(m => [m.id, m.author]));
  const missing = quoteIds.filter(id => !quoteAuthor.has(id));
  if (missing.length) for (const r of (await DB.prepare('SELECT id,author FROM office_messages WHERE id IN (' + qs(missing) + ')').bind(...missing).all()).results) quoteAuthor.set(r.id, r.author);
  const leadIds = calls.filter(c => c.kind === 'call').map(c => c.id);
  const kids = await reviewChildren(DB, leadIds);
  const callById = new Map(calls.map(c => [c.id, c]));
  const groups = [], turns = [];
  for (const g of open) {
    const rows = calls.filter(c => c.msg_id === g.id && c.status !== 'closed');
    const thread = msgs.filter(m => m.group_id === g.id);
    const called = new Set(rows.map(r => r.role));
    const root = thread.find(m => m.id === g.id);
    const broadcast = g.caller === 'admin' && root && !root.quote_id && !mentionsOf(root.body).some(r => AGENTS.includes(r));
    const replies = thread.length - 1;
    const members = [...new Set([...(AGENTS.includes(g.caller) ? [g.caller] : []), ...rows.map(r => r.role)])];
    const info = { ...g, replies, rows, last: thread.at(-1)?.id ?? g.id };
    groups.push(info);
    for (const role of members) {
      const row = rows.find(r => r.role === role) || null;
      const mine = thread.filter(m => m.author === role);
      const base = { group: g.id, msg_id: g.id, role, caller: g.caller, approval: g.approval, replies, max_replies: g.max_replies, call_id: row?.id ?? null, call_kind: row?.kind ?? 'caller' };
      if (row && !row.answer_id) {
        const reviews = row.kind === 'call' ? kids.get(row.id) || [] : [];
        const reviewed = reviews.filter(r => r.answer_id).length;
        const phase = row.kind === 'review' ? 'review' : reviews.length ? (reviewed >= reviews.length ? 'conclude' : 'reviewing') : 'call';
        turns.push({ ...base, id: row.id, kind: row.kind, parent_id: row.parent_id, phase, reviewers: reviews.length, reviewed, created_at: row.created_at, last: info.last, by: g.caller, broadcast });
        continue;
      }
      // 검토 부탁(내가 건 검토 대화)의 답은, 내 담당 호출에 아직 답하지 않았으면 그 담당 호출 차례(reviewing·conclude)로 본다.
      if (!row && AGENTS.includes(g.caller)) {
        const reviewRow = rows.find(r => r.kind === 'review' && r.parent_id);
        const lead = reviewRow && callById.get(reviewRow.parent_id);
        if (lead && lead.role === role && !lead.answer_id && lead.status === 'waiting') continue;
      }
      const since = mine.length ? mine.at(-1).id : 0;
      const toMe = thread.filter(m => m.id > since && addresses(m, role, g, called, quoteAuthor));
      if (!toMe.length) continue;
      const lastTo = toMe.at(-1);
      turns.push({ ...base, id: row ? row.id : 'g' + g.id, kind: row ? row.kind : 'caller', phase: 'reply', reviewers: 0, reviewed: 0, created_at: lastTo.created_at, last: info.last, by: lastTo.author });
    }
  }
  return { groups, turns };
}

// 비서 차례 주소(/api/collab-turns)에 넣을 사무실 차례(한 줄씩, 글 내용 없이).
export async function officeTurns(DB, now = Date.now()) {
  const { turns } = await officeState(DB, now);
  return turns.map(t => {
    const name = LABELS[t.by] || '누군가', me = LABELS[t.role], count = ' (' + t.replies + '/' + t.max_replies + ')';
    const text = t.phase === 'review' ? '사무실 · ' + subject(name) + ' 같이 검토 부탁 · ' + me + ' 검토 차례'
      : t.phase === 'conclude' ? '사무실 · 검토가 모였어요 · ' + me + ' 결론 차례'
      : t.phase === 'reviewing' ? '사무실 · ' + me + ' 담당 · 검토 기다리는 중(답은 언제든)'
      : t.phase === 'reply' ? '사무실 · ' + subject(name) + ' 답함 · ' + me + ' 이어서 답할 차례' + count
      : '사무실 · ' + subject(name) + (t.broadcast ? ' 모두를 부름' : ' @로 부름') + (t.approval ? '(대표님 확인)' : '') + ' · ' + me + ' 답 차례';
    return { ...t, text };
  });
}

// 내 할 일(비서 화면): 내가 불렸거나 내가 건 열린 대화. turn이면 지금 답할 차례.
function mineOf(state, viewer) {
  const turnBy = new Map(state.turns.filter(t => t.role === viewer).map(t => [t.group, t]));
  const out = [];
  for (const g of state.groups) {
    const row = g.rows.find(r => r.role === viewer);
    if (!row && g.caller !== viewer) continue;
    const t = turnBy.get(g.id);
    out.push({ id: row?.id ?? null, group: g.id, msg_id: g.id, kind: row ? row.kind : 'caller', parent_id: row?.parent_id ?? null, caller: g.caller, approval: g.approval,
      answered: !!row?.answer_id, turn: !!t, phase: t?.phase ?? null, reviewers: t?.reviewers ?? 0, reviewed: t?.reviewed ?? 0,
      replies: g.replies, max_replies: g.max_replies, created_at: row?.created_at ?? g.created_at, last: g.last });
  }
  // 차례인 것 먼저, 그다음 오래된 것부터
  return out.sort((a, b) => b.turn - a.turn || a.group - b.group);
}

// 목록: 최근 60개(오래된 것부터). before=번호면 그 앞 60개. 내 할 일(열린 대화)과 비서마다 마지막 확인 시각도 준다.
// 화면이 15초마다 다시 볼 때 먼저 묻는 값. 새 말(가장 큰 말 번호), 열린 대화 목록, 비서 확인 시각 중 하나라도 바뀌면 달라진다.
// 같으면 화면은 대화 전체(60개 + 호출·대화 정보)를 다시 읽지 않는다. 읽는 줄은 열린 대화 수 + 몇 줄뿐(2026-12-17 D1 한도 초과 뒤).
export async function officeStamp(DB) {
  const row = await DB.prepare("SELECT (SELECT MAX(id) FROM office_messages) AS m,(SELECT group_concat(id) FROM office_groups WHERE status='open') AS g,(SELECT MAX(at) FROM collab_seen) AS s").first();
  return [row?.m ?? 0, row?.g ?? '', row?.s ?? 0].join('|');
}

export async function loadOffice(DB, viewer, { before, now } = {}) {
  const state = await officeState(DB, now ?? Date.now());
  const args = []; let cond = '';
  if (before) { cond = ' WHERE id<?'; args.push(before); }
  const { results } = await DB.prepare('SELECT ' + MSG + ' FROM office_messages' + cond + ' ORDER BY id DESC LIMIT ' + (PAGE + 1)).bind(...args).all();
  const shown = results.slice(0, PAGE).reverse();
  const messages = await decorate(DB, shown);
  // 상태 줄용: 이 화면의 담당 호출마다 검토 호출을 붙인다(검토 호출은 다른 말에 매달려 있다).
  const leadIds = messages.flatMap(m => m.calls.filter(c => c.kind === 'call').map(c => c.id));
  const kids = await reviewChildren(DB, leadIds);
  for (const m of messages) for (const c of m.calls) if (c.kind === 'call') c.reviews = kids.get(c.id) || [];
  const seen = await DB.prepare('SELECT role,at FROM collab_seen').all();
  return { viewer, messages, mine: viewer === 'admin' ? [] : mineOf(state, viewer),
    seen: Object.fromEntries(seen.results.map(s => [s.role, s.at])),
    next_before: results.length > shown.length ? shown[0].id : null };
}

// 호출(또는 대화) 하나를 읽을 것: 부른 말, 인용한 말, 그 앞 10개, 그 대화에 오간 말, 내가 마지막으로 읽은 뒤의 말(30개까지).
// target: { call: 호출 줄 번호 } 또는 { group: 대화 번호(부른 말 번호) }
export async function loadCallContext(DB, viewer, target, now = Date.now()) {
  const want = typeof target === 'number' ? { call: target } : target || {};
  let call = null, groupId;
  if (want.call) {
    call = await DB.prepare('SELECT ' + CALL + ' FROM office_calls WHERE id=?').bind(want.call).first();
    if (!call || (viewer !== 'admin' && call.role !== viewer)) return fail('없는 호출이에요.', 404);
    groupId = call.msg_id;
  } else groupId = want.group;
  const state = await officeState(DB, now);
  const g = (await groupsById(DB, [groupId])).get(groupId);
  if (!g) return fail('없는 호출이에요.', 404);
  if (!call && viewer !== 'admin') {
    call = await DB.prepare('SELECT ' + CALL + ' FROM office_calls WHERE msg_id=? AND role=?').bind(groupId, viewer).first();
    if (!call && g.caller !== viewer) return fail('없는 호출이에요.', 404);
  }
  const reader = call?.role || viewer;
  const read = await DB.prepare('SELECT last_read FROM office_reads WHERE role=?').bind(reader).first();
  const lastRead = read?.last_read || 0;
  const [calling, before, unread, thread, rows] = await DB.batch([
    DB.prepare('SELECT ' + MSG + ' FROM office_messages WHERE id=?').bind(groupId),
    DB.prepare('SELECT ' + MSG + ' FROM office_messages WHERE id<? ORDER BY id DESC LIMIT ' + CONTEXT_BEFORE).bind(groupId),
    DB.prepare('SELECT ' + MSG + ' FROM office_messages WHERE id>? AND id<>? ORDER BY id LIMIT ' + CONTEXT_UNREAD).bind(lastRead, groupId),
    DB.prepare('SELECT ' + MSG.split(',').map(c => 'm.' + c).join(',') + ' FROM office_group_msgs gm JOIN office_messages m ON m.id=gm.msg_id WHERE gm.group_id=? AND m.id<>? ORDER BY m.id').bind(groupId, groupId),
    DB.prepare('SELECT ' + CALL + ' FROM office_calls WHERE msg_id=? ORDER BY id').bind(groupId),
  ]);
  const msg = calling.results[0];
  const byId = new Map([...before.results, ...unread.results, ...thread.results].map(r => [r.id, r]));
  let quoted = msg?.quote_id ? byId.get(msg.quote_id) : null;
  if (msg?.quote_id && !quoted) quoted = await DB.prepare('SELECT ' + MSG + ' FROM office_messages WHERE id=?').bind(msg.quote_id).first();
  const parent = call?.parent_id ? await DB.prepare('SELECT ' + CALL + ' FROM office_calls WHERE id=?').bind(call.parent_id).first() : null;
  const reviews = call?.kind === 'call' ? (await reviewChildren(DB, [call.id])).get(call.id) || [] : [];
  // 결론을 쓸 때 볼 검토 답
  const reviewAnswers = reviews.filter(r => r.answer_id).map(r => r.answer_id);
  const answers = reviewAnswers.length ? (await DB.prepare('SELECT ' + MSG + ' FROM office_messages WHERE id IN (' + qs(reviewAnswers) + ') ORDER BY id').bind(...reviewAnswers).all()).results : [];
  const before10 = before.results.reverse();
  const threadIds = new Set(thread.results.map(r => r.id));
  const seenIds = new Set([...before10.map(r => r.id), msg?.id, ...threadIds]);
  const me = viewer === 'admin' ? null : mineOf(state, viewer).find(x => x.group === groupId) || null;
  return json({ call, group: { ...g, rows: rows.results }, message: msg || null, quoted: quoted || null, before: before10, thread: thread.results,
    unread: unread.results.filter(r => !seenIds.has(r.id)), last_read: lastRead, parent, reviews, review_answers: answers, me,
    can_close: g.status === 'open' && (viewer === 'admin' || viewer === g.caller),
    // 마무리하면 결론이 되는지: 검토를 부탁한 담당 호출이면 결론, 검토 호출이면 검토, 아니면 답.
    answer_kind: call?.kind === 'review' ? 'review' : reviews.length ? 'conclusion' : 'answer',
    read_upto: Math.max(msg?.id || 0, ...unread.results.map(r => r.id), ...threadIds) });
}

async function prior(DB, viewer, request_id) {
  return DB.prepare('SELECT id FROM office_messages WHERE author=? AND request_id=?').bind(viewer, request_id).first();
}
// 새 호출 대화: 부른 말 + 대화 줄 + 불린 비서마다 호출 줄.
async function startGroup(DB, { at, viewer, body, kind = 'msg', quote_id, call_id, request_id, called, callKind = 'call', parent_id = null, approval = null }) {
  const sel = 'FROM office_messages WHERE author=? AND request_id=?';
  const steps = [
    DB.prepare('INSERT INTO office_messages(created_at,author,body,kind,quote_id,call_id,request_id) VALUES(?,?,?,?,?,?,?) ON CONFLICT DO NOTHING')
      .bind(at, viewer, body, kind, quote_id || null, call_id || null, request_id),
  ];
  if (called.length) {
    steps.push(DB.prepare("INSERT OR IGNORE INTO office_groups(id,caller,approval,status,max_replies,created_at,last_at) SELECT id,?,?,'open',?,?,? " + sel).bind(viewer, approval, MAX_REPLIES, at, at, viewer, request_id));
    steps.push(DB.prepare('INSERT OR IGNORE INTO office_group_msgs(msg_id,group_id) SELECT id,id ' + sel).bind(viewer, request_id));
    for (const role of called) steps.push(DB.prepare("INSERT INTO office_calls(msg_id,role,caller,kind,parent_id,status,created_at) SELECT id,?,?,?,?,'waiting',? " + sel + ' ON CONFLICT DO NOTHING')
      .bind(role, viewer, callKind, parent_id, at, viewer, request_id));
  }
  await DB.batch(steps);
  return prior(DB, viewer, request_id);
}

// 대화 하나에 말 하나 넣기(열려 있고 답이 다 차지 않았을 때만). final이면 대화를 닫는다(검토를 부탁한 담당이면 검토 대화도).
async function postInGroup(DB, { at, viewer, body, kind, quote_id, row, group, request_id, readUpto, final, alsoClose = [] }) {
  const sel = 'FROM office_messages WHERE author=? AND request_id=?';
  const steps = [
    DB.prepare('INSERT INTO office_messages(created_at,author,body,kind,quote_id,call_id,request_id) SELECT ?,?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM office_groups g WHERE g.id=? AND g.status=\'open\' AND (SELECT COUNT(*) FROM office_group_msgs m WHERE m.group_id=g.id)<=g.max_replies) ON CONFLICT DO NOTHING')
      .bind(at, viewer, body, kind, quote_id || null, row?.id || null, request_id, group.id),
    DB.prepare('INSERT OR IGNORE INTO office_group_msgs(msg_id,group_id) SELECT id,? ' + sel).bind(group.id, viewer, request_id),
    DB.prepare('UPDATE office_groups SET last_at=? WHERE id=? AND EXISTS (SELECT 1 ' + sel + ')').bind(at, group.id, viewer, request_id),
  ];
  if (row) steps.push(DB.prepare('UPDATE office_calls SET answer_id=COALESCE(answer_id,(SELECT id ' + sel + ')), done_at=COALESCE(done_at,?) WHERE id=? AND EXISTS (SELECT 1 ' + sel + ')')
    .bind(viewer, request_id, at, row.id, viewer, request_id));
  if (viewer !== 'admin') {
    // 마지막으로 읽은 자리는 답이 올라간 뒤에만 옮긴다(받은 맥락 끝까지, 없으면 부른 말까지). 아직 없는 번호는 읽은 것으로 치지 않는다.
    steps.push(DB.prepare('INSERT INTO office_reads(role,last_read) SELECT ?,MIN(?,(SELECT MAX(id) FROM office_messages)) WHERE EXISTS (SELECT 1 ' + sel + ') ON CONFLICT(role) DO UPDATE SET last_read=MAX(last_read,excluded.last_read)')
      .bind(viewer, Math.max(group.id, validId(readUpto) ? readUpto : 0), viewer, request_id));
  }
  // 답이 다 차면 닫는다.
  const full = 'EXISTS (SELECT 1 FROM office_groups g WHERE g.id=? AND (SELECT COUNT(*) FROM office_group_msgs m WHERE m.group_id=g.id)>g.max_replies)';
  steps.push(DB.prepare("UPDATE office_calls SET status=CASE WHEN answer_id IS NULL THEN 'closed' ELSE 'done' END, done_at=COALESCE(done_at,?) WHERE status='waiting' AND msg_id=? AND " + full).bind(at, group.id, group.id));
  steps.push(DB.prepare("UPDATE office_groups SET status='closed', closed_at=?, closed_by='limit' WHERE status='open' AND id=? AND " + full).bind(at, group.id, group.id));
  await DB.batch(steps);
  const posted = await prior(DB, viewer, request_id);
  if (posted && final) await DB.batch(closeSteps(DB, [group.id, ...alsoClose], kind === 'conclusion' ? 'conclusion' : 'final', at));
  return posted;
}

async function findGroup(DB, viewer, input) {
  let row = null, groupId = null;
  if (input.call_id !== undefined && input.call_id !== null) {
    const callId = Number(input.call_id);
    if (!validId(callId)) return { error: fail('답할 호출 번호가 필요해요.') };
    row = await DB.prepare('SELECT ' + CALL + ' FROM office_calls WHERE id=?').bind(callId).first();
    if (!row || (row.role !== viewer && viewer !== 'admin')) return { error: fail('나에게 온 호출이 아니에요.', 403) };
    if (viewer === 'admin') row = null;
    groupId = row ? row.msg_id : (await DB.prepare('SELECT msg_id FROM office_calls WHERE id=?').bind(callId).first()).msg_id;
  } else {
    groupId = Number(input.group_id);
    if (!validId(groupId)) return { error: fail('답할 호출 번호가 필요해요.') };
  }
  const group = (await groupsById(DB, [groupId])).get(groupId);
  if (!group) return { error: fail('없는 호출이에요.', 404) };
  if (!row && viewer !== 'admin') row = await DB.prepare('SELECT ' + CALL + ' FROM office_calls WHERE msg_id=? AND role=?').bind(groupId, viewer).first();
  if (viewer !== 'admin' && !row && group.caller !== viewer) return { error: fail('나에게 온 호출이 아니에요.', 403) };
  if (row?.status === 'closed') return { error: fail('닫힌 호출이에요.', 409) };
  return { row, group };
}

export async function officeWrite(DB, viewer, input, at = Date.now()) {
  if (viewer !== 'admin' && !AGENTS.includes(viewer)) return fail('사무실에 쓸 수 없어요.', 403);
  const { action, request_id } = input || {};
  if (!['send', 'answer', 'review', 'close'].includes(action)) return fail('지원하지 않는 동작이에요.');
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
  await expireIdle(DB, at);

  // 호출 닫기: 대표님은 어느 호출이든, 비서는 자기가 건 호출만. 말은 남기지 않는다.
  if (action === 'close') {
    const found = await findGroup(DB, viewer, input);
    if (found.error) return found.error;
    const { group } = found;
    if (viewer !== 'admin' && group.caller !== viewer) return fail('호출은 대표님이나 호출을 건 사람만 닫을 수 있어요.', 403);
    if (group.status !== 'open') return json({ id: group.id, closed: true, already: true });
    // 담당 호출을 닫으면 그 검토 대화도 같이 닫는다.
    const kids = (await DB.prepare("SELECT DISTINCT k.msg_id FROM office_calls c JOIN office_calls k ON k.parent_id=c.id WHERE c.msg_id=?").bind(group.id).all()).results.map(r => r.msg_id);
    await DB.batch(closeSteps(DB, [group.id, ...kids], viewer, at));
    return json({ id: group.id, closed: true });
  }

  // 새 말. 대표님: @ 지정은 지정한 비서만, 수신자 없는 새 말은 모두에게 호출. 열린 대화의 인용 답글은 그 대화에만 들어간다.
  // 비서: 대표님께 먼저 여쭌 확인(approval)과 함께 다른 비서를 @로 부를 때만 새 호출을 건다.
  if (action === 'send') {
    if (!raw) return fail('보낼 말을 써 주세요.');
    const named = mentionsOf(raw).filter(r => AGENTS.includes(r) && r !== viewer);
    if (viewer === 'admin') {
      if (!named.length && quote_id) {
        const gm = await DB.prepare("SELECT g.id FROM office_group_msgs gm JOIN office_groups g ON g.id=gm.group_id WHERE gm.msg_id=? AND g.status='open'").bind(quote_id).first();
        if (gm) {
          const group = (await groupsById(DB, [gm.id])).get(gm.id);
          const row = await postInGroup(DB, { at, viewer, body: raw, kind: 'msg', quote_id, row: null, group, request_id });
          if (row) return json({ id: row.id, called: [], group: group.id }, 201);
        }
      }
      const recipients = named.length || quote_id ? named : AGENTS;
      const row = await startGroup(DB, { at, viewer, body: raw, quote_id, request_id, called: recipients });
      return json({ id: row?.id, called: recipients, group: recipients.length ? row?.id : null }, 201);
    }
    if (!named.length) return fail('사무실에서 비서는 불린 호출에 답하거나, 대표님께 먼저 여쭌 뒤 @이름으로 다른 비서를 부를 수 있어요.', 403);
    if (named.length > MAX_AGENT_CALLEES) return fail('비서는 한 번에 ' + MAX_AGENT_CALLEES + '명까지 부를 수 있어요.');
    const approval = typeof input.approval === 'string' ? input.approval.trim() : '';
    if (!approval || approval.includes('\n') || [...approval].length > MAX_APPROVAL) return fail('대표님께 언제 어느 채팅에서 확인받았는지 한 줄(' + MAX_APPROVAL + '자까지)로 써 주세요.');
    const today = await DB.prepare('SELECT COUNT(*) AS n FROM office_groups WHERE caller=? AND approval IS NOT NULL AND created_at>=?').bind(viewer, kstDayStart(at)).first();
    if (today.n >= AGENT_CALLS_PER_DAY) return fail('오늘은 호출을 ' + AGENT_CALLS_PER_DAY + '번 다 걸었어요. 급하면 대표님께 부탁해 주세요.', 429);
    const row = await startGroup(DB, { at, viewer, body: raw, quote_id, request_id, called: named, approval });
    return json({ id: row?.id, called: named, group: row?.id }, 201);
  }

  const found = await findGroup(DB, viewer, input);
  if (found.error) return found.error;
  const { row, group } = found;
  if (group.status !== 'open') return fail(group.closed_by === 'limit' ? '이 호출은 답이 ' + group.max_replies + '개 다 찼어요. 더 필요하면 새로 불러 주세요.' : '닫힌 호출이에요.', 409);

  // 같이 검토: 담당 호출에서 한 번, 2명까지. 말은 「@이름 @이름 같이 검토: 이유」로 남고, 검토 부탁도 호출 대화 하나가 된다.
  if (action === 'review') {
    if (!row || row.kind !== 'call') return fail('검토 호출에서는 다른 비서에게 검토를 부탁할 수 없어요.', 409);
    const have = await DB.prepare('SELECT COUNT(*) AS n FROM office_calls WHERE parent_id=?').bind(row.id).first();
    if (have.n) return fail('이 호출에서는 이미 같이 검토를 부탁했어요.', 409);
    const list = Array.isArray(input.reviewers) ? input.reviewers : [];
    if (!list.length || list.length > MAX_REVIEWERS || new Set(list).size !== list.length || list.some(r => !AGENTS.includes(r) || r === viewer)) return fail('같이 검토할 비서를 1~' + MAX_REVIEWERS + '명(나는 빼고) 골라 주세요.');
    const reason = raw.split('\n')[0].trim();
    if (!reason || [...reason].length > 200) return fail('왜 같이 검토하는지 한 줄(200자까지)로 써 주세요.');
    const body = list.map(r => '@' + LABELS[r]).join(' ') + ' 같이 검토: ' + reason;
    const made = await startGroup(DB, { at, viewer, body, kind: 'review-ask', quote_id: quote_id || row.msg_id, call_id: row.id, request_id, called: list, callKind: 'review', parent_id: row.id });
    return json({ id: made?.id, reviewers: list, group: made?.id }, 201);
  }

  // 답(또는 검토 답, 결론). 열린 동안 여러 번 쓸 수 있다.
  if (!raw) return fail('답할 말을 써 주세요.');
  const { results: thread } = await DB.prepare('SELECT m.id,m.author FROM office_group_msgs gm JOIN office_messages m ON m.id=gm.msg_id WHERE gm.group_id=? ORDER BY m.id DESC LIMIT ' + (MAX_STREAK + 1)).bind(group.id).all();
  if (thread.length >= MAX_STREAK && thread.slice(0, MAX_STREAK).every(m => m.author === viewer)) return fail('같은 호출에서 ' + MAX_STREAK + '번 잇따라 썼어요. 다른 사람 답을 기다려 주세요.', 409);
  const final = input.final === true;
  let alsoClose = [];
  if (final) {
    if (row?.kind === 'review') return fail('검토 호출은 검토를 부탁한 담당이나 대표님이 닫아요.', 409);
    const waiting = await DB.prepare("SELECT COUNT(*) AS n FROM office_calls WHERE msg_id=? AND status='waiting' AND answer_id IS NULL AND role<>?").bind(group.id, viewer).first();
    if (waiting.n) return fail('아직 한 번도 답하지 않은 비서가 있어서 마무리할 수 없어요.', 409);
    if (row) alsoClose = (await DB.prepare('SELECT DISTINCT msg_id FROM office_calls WHERE parent_id=?').bind(row.id).all()).results.map(r => r.msg_id);
  }
  const kind = viewer === 'admin' ? 'msg' : row?.kind === 'review' ? 'review' : final && alsoClose.length ? 'conclusion' : 'answer';
  // 인용을 고르지 않았으면: 첫 답은 부른 말, 그 뒤로는 이 대화에서 남이 한 마지막 말.
  const lastOther = thread.find(m => m.author !== viewer);
  const quote = quote_id || (row && !row.answer_id ? group.id : lastOther?.id || group.id);
  const posted = await postInGroup(DB, { at, viewer, body: raw, kind, quote_id: quote, row, group, request_id, readUpto: Number(input.read_upto), final, alsoClose });
  if (!posted) return fail('그 사이 호출이 닫혔거나 답이 다 찼어요. 다시 불러와 주세요.', 409);
  const after = (await groupsById(DB, [group.id])).get(group.id);
  return json({ id: posted.id, kind, group: group.id, replies: after?.replies ?? null, max_replies: group.max_replies, closed: after?.status === 'closed' }, 201);
}
