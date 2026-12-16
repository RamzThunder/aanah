// 비서실 옮기기: 한 사이트(예: 미리보기)의 비서실 내용을 JSON 파일 하나로 내보내고, 다른 사이트(예: 정식)에서 가져온다.
//   옮기는 것: 글, 일반 답변, 라운드와 토론 기록(초안·검토·정리·얌의 답), 확정, 휴지통 상태, 멤버 카드(소개·프사).
//   옮기지 않는 것: 비서 연결(링크·세션·예약 연결), 마지막 확인 시각, 비밀값. 비서 연결은 새 사이트에서 다시 만든다.
// 글 번호는 사이트마다 달라서, 글은 (쓴 사람, 요청 번호)로 알아본다. 같은 파일을 두 번 가져와도 겹치지 않는다.
import { json } from './_lib.js';
import { ROSTER, photoOk } from './_collab-members.js';

const FORMAT = 'aanah-collab-export', VERSION = 1;
const ROLES = ROSTER.map(([r]) => r), AGENTS = ROLES.filter(r => r !== 'admin');
const fail = (error, status = 400) => json({ error }, status);

export async function exportCollab(DB) {
  const key = "t.author AS topic_author, t.request_id AS topic_request_id";
  const [topics, replies, loops, entries, trash, members] = await DB.batch([
    DB.prepare('SELECT created_at,author,title,body,assignees,decision,decided_at,request_id FROM collab_topics ORDER BY id'),
    DB.prepare(`SELECT ${key}, r.created_at, r.author, r.body, r.request_id FROM collab_replies r JOIN collab_topics t ON t.id=r.topic_id ORDER BY r.id`),
    DB.prepare(`SELECT ${key}, d.lead, d.round_no, d.phase, d.started_at, d.updated_at FROM collab_loops d JOIN collab_topics t ON t.id=d.topic_id ORDER BY t.id`),
    DB.prepare(`SELECT ${key}, e.round_no, e.phase, e.author, e.peer, e.body, e.request_id, e.created_at FROM collab_loop_entries e JOIN collab_topics t ON t.id=e.topic_id ORDER BY t.id, e.round_no, e.created_at`),
    DB.prepare(`SELECT ${key}, x.at FROM collab_trash x JOIN collab_topics t ON t.id=x.topic_id ORDER BY x.at`),
    DB.prepare('SELECT role,intro,photo,updated_at FROM collab_members ORDER BY role'),
  ]);
  return {
    format: FORMAT, version: VERSION, exported_at: Date.now(),
    topics: topics.results.map(t => ({ ...t, assignees: JSON.parse(t.assignees) })),
    replies: replies.results, loops: loops.results, entries: entries.results, trash: trash.results, members: members.results,
  };
}

// ---- 가져오기: 파일 내용을 하나하나 확인한다. 하나라도 이상하면 아무것도 넣지 않는다. ----
const str = (v, max, empty = false) => typeof v === 'string' && v.length <= max && (empty || v.trim().length > 0);
const time = v => Number.isSafeInteger(v) && v > 0;
const reqId = v => typeof v === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(v);
const role = v => ROLES.includes(v);
const keyed = x => role(x.topic_author) && reqId(x.topic_request_id);
const LIMITS = { topics: 2000, replies: 20000, loops: 2000, entries: 40000, trash: 2000, members: ROLES.length };

function check(data) {
  if (!data || data.format !== FORMAT || data.version !== VERSION) return '비서실 내보내기 파일이 아니에요.';
  for (const [name, max] of Object.entries(LIMITS)) {
    if (!Array.isArray(data[name]) || data[name].length > max) return '파일의 ' + name + ' 부분을 읽지 못했어요.';
  }
  const ok = {
    topics: t => time(t.created_at) && role(t.author) && str(t.title, 120) && str(t.body, 3000) && reqId(t.request_id) &&
      Array.isArray(t.assignees) && t.assignees.length >= 1 && t.assignees.length <= AGENTS.length && t.assignees.every(a => AGENTS.includes(a)) &&
      new Set(t.assignees).size === t.assignees.length &&
      (t.decision === null || str(t.decision, 1600)) && (t.decided_at === null || time(t.decided_at)),
    replies: r => keyed(r) && time(r.created_at) && role(r.author) && str(r.body, 3000) && reqId(r.request_id),
    loops: d => keyed(d) && AGENTS.includes(d.lead) && Number.isSafeInteger(d.round_no) && d.round_no >= 1 && d.round_no <= 1000 &&
      ['draft', 'review', 'synthesis', 'complete'].includes(d.phase) && time(d.started_at) && time(d.updated_at),
    entries: e => keyed(e) && Number.isSafeInteger(e.round_no) && e.round_no >= 1 && e.round_no <= 1000 &&
      ['draft', 'review', 'synthesis', 'answer'].includes(e.phase) && role(e.author) && (e.peer === null || AGENTS.includes(e.peer)) &&
      str(e.body, 8000) && reqId(e.request_id) && time(e.created_at),
    trash: x => keyed(x) && time(x.at),
    members: m => role(m.role) && str(m.intro, 200, true) && photoOk(m.photo) && time(m.updated_at),
  };
  for (const [name, test] of Object.entries(ok)) {
    const bad = data[name].findIndex(item => !item || typeof item !== 'object' || !test(item));
    if (bad >= 0) return '파일의 ' + name + ' ' + (bad + 1) + '번째 항목이 올바르지 않아요.';
  }
  const known = new Set(data.topics.map(t => t.author + '\n' + t.request_id));
  if (known.size !== data.topics.length) return '파일에 같은 글이 두 번 들어 있어요.';
  for (const name of ['replies', 'loops', 'entries', 'trash']) {
    if (data[name].some(x => !known.has(x.topic_author + '\n' + x.topic_request_id))) return '파일의 ' + name + '에 글이 없는 항목이 있어요.';
  }
  return '';
}

// 한 묶음이 너무 크지 않게 나눈다(D1 값 하나 크기 제한 대비).
function chunks(list, limit = 800000) {
  const out = []; let part = [], size = 0;
  for (const item of list) {
    const n = JSON.stringify(item).length;
    if (part.length && size + n > limit) { out.push(part); part = []; size = 0; }
    part.push(item); size += n;
  }
  if (part.length) out.push(part);
  return out;
}

const J = f => `json_extract(j.value,'$.${f}')`;
const TOPIC = `JOIN collab_topics t ON t.author=${J('topic_author')} AND t.request_id=${J('topic_request_id')}`;
const SQL = {
  topics: `INSERT INTO collab_topics(created_at,author,title,body,assignees,decision,decided_at,request_id)
    SELECT ${J('created_at')},${J('author')},${J('title')},${J('body')},json(${J('assignees')}),${J('decision')},${J('decided_at')},${J('request_id')}
    FROM json_each(?) j WHERE true ON CONFLICT(author,request_id) DO NOTHING`,
  replies: `INSERT INTO collab_replies(topic_id,created_at,author,body,request_id)
    SELECT t.id,${J('created_at')},${J('author')},${J('body')},${J('request_id')} FROM json_each(?) j ${TOPIC} WHERE true ON CONFLICT DO NOTHING`,
  loops: `INSERT INTO collab_loops(topic_id,lead,round_no,phase,started_at,updated_at)
    SELECT t.id,${J('lead')},${J('round_no')},${J('phase')},${J('started_at')},${J('updated_at')} FROM json_each(?) j ${TOPIC} WHERE true ON CONFLICT DO NOTHING`,
  entries: `INSERT INTO collab_loop_entries(topic_id,round_no,phase,author,peer,body,request_id,created_at)
    SELECT t.id,${J('round_no')},${J('phase')},${J('author')},${J('peer')},${J('body')},${J('request_id')},${J('created_at')}
    FROM json_each(?) j ${TOPIC} JOIN collab_loops d ON d.topic_id=t.id WHERE true ON CONFLICT DO NOTHING`,
  trash: `INSERT INTO collab_trash(topic_id,at) SELECT t.id,${J('at')} FROM json_each(?) j ${TOPIC} WHERE true ON CONFLICT DO NOTHING`,
  // 멤버 카드는 가져온 쪽이 더 최근에 고친 것일 때만 바꾼다.
  members: `INSERT INTO collab_members(role,intro,photo,updated_at) SELECT ${J('role')},${J('intro')},${J('photo')},${J('updated_at')}
    FROM json_each(?) j WHERE true ON CONFLICT(role) DO UPDATE SET intro=excluded.intro,photo=excluded.photo,updated_at=excluded.updated_at
    WHERE excluded.updated_at>collab_members.updated_at`,
};

export async function importCollab(DB, data) {
  const problem = check(data);
  if (problem) return fail(problem);
  const plan = [];
  // 글 → 라운드 → 토론 기록 순서로 넣는다(앞의 것이 있어야 뒤의 것이 붙는다). 한 번에 처리해서 중간에 끊기면 아무것도 안 들어간다.
  for (const name of ['topics', 'replies', 'loops', 'entries', 'trash', 'members']) {
    for (const part of chunks(data[name])) plan.push([name, DB.prepare(SQL[name]).bind(JSON.stringify(part))]);
  }
  const results = plan.length ? await DB.batch(plan.map(([, stmt]) => stmt)) : [];
  const added = {};
  results.forEach((r, i) => { added[plan[i][0]] = (added[plan[i][0]] || 0) + (r.meta?.changes || 0); });
  return json({ ok: true, topics: data.topics.length, added });
}
