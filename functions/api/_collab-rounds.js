// 비서 토론 라운드. 한 안건 안에서 라운드가 반복된다.
//   초안(draft) → 교차 검토(review) → 정리(synthesis) → 얌 답 기다림(complete)
//   얌이 답하면 같은 안건의 다음 라운드가 초안부터 다시 열린다. 얌이 확정(decide)해야만 안건이 닫힌다.
//
// 표는 두 개를 새로 쓴다(collab_loops, collab_loop_entries). 예전 파일럿의 collab_rounds·collab_round_entries는
// 건드리지 않고 그대로 두며, 처음 실행할 때 그 내용을 1라운드로 복사만 한다(이미 복사된 줄은 다시 넣지 않는다).
import { json } from './_lib.js';

export const roundSchema = [
  // 예전 파일럿 표. 새 코드는 읽기(복사)만 한다.
  "CREATE TABLE IF NOT EXISTS collab_rounds (topic_id INTEGER PRIMARY KEY REFERENCES collab_topics(id), lead TEXT NOT NULL, phase TEXT NOT NULL CHECK(phase IN ('draft','review','synthesis','complete')), started_at INTEGER NOT NULL, final_at INTEGER, final_text TEXT, final_request_id TEXT)",
  "CREATE TABLE IF NOT EXISTS collab_round_entries (topic_id INTEGER NOT NULL REFERENCES collab_rounds(topic_id), phase TEXT NOT NULL CHECK(phase IN ('draft','review')), author TEXT NOT NULL, peer TEXT, body TEXT NOT NULL, request_id TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(topic_id,phase,author)) WITHOUT ROWID",
  // 반복 라운드용 표. phase='complete'는 "이번 라운드 정리 끝, 얌 답 기다림"이라는 뜻이다(예전 비서 연동과 값을 맞췄다).
  "CREATE TABLE IF NOT EXISTS collab_loops (topic_id INTEGER PRIMARY KEY REFERENCES collab_topics(id), lead TEXT NOT NULL, round_no INTEGER NOT NULL DEFAULT 1, phase TEXT NOT NULL CHECK(phase IN ('draft','review','synthesis','complete')), started_at INTEGER NOT NULL, updated_at INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS collab_loop_entries (topic_id INTEGER NOT NULL REFERENCES collab_loops(topic_id), round_no INTEGER NOT NULL, phase TEXT NOT NULL CHECK(phase IN ('draft','review','synthesis','answer')), author TEXT NOT NULL, peer TEXT, body TEXT NOT NULL, request_id TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(topic_id,round_no,phase,author)) WITHOUT ROWID",
  // 예전 파일럿 기록을 1라운드로 옮겨 적는다. 이미 있는 줄은 건너뛴다.
  "INSERT OR IGNORE INTO collab_loops(topic_id,lead,round_no,phase,started_at,updated_at) SELECT topic_id,lead,1,phase,started_at,COALESCE(final_at,started_at) FROM collab_rounds",
  "INSERT OR IGNORE INTO collab_loop_entries(topic_id,round_no,phase,author,peer,body,request_id,created_at) SELECT topic_id,1,phase,author,peer,body,request_id,created_at FROM collab_round_entries",
  "INSERT OR IGNORE INTO collab_loop_entries(topic_id,round_no,phase,author,peer,body,request_id,created_at) SELECT topic_id,1,'synthesis',lead,NULL,final_text,COALESCE(final_request_id,'legacy-final'),COALESCE(final_at,started_at) FROM collab_rounds WHERE final_text IS NOT NULL",
];

const fail = (error, status=400) => json({ error }, status);
const clean = (s, max) => typeof s === 'string' && s.trim().length && s.trim().length <= max ? s.trim() : '';
const keyOk = s => typeof s === 'string' && /^[A-Za-z0-9_-]{8,80}$/.test(s);

// 정리 담당의 글은 JSON으로 저장한다. 예전 파일럿의 open_question도 question으로 읽는다.
function parseFinal(body) {
  try {
    const v = JSON.parse(body);
    const question = v.question || v.open_question || '';
    return { recommendation:v.recommendation||'', reasons:v.reasons||'', tests:v.tests||'', question, open_question:question };
  } catch { return { recommendation:body, reasons:'', tests:'', question:'', open_question:'' }; }
}

// ?mine=1 목록: 관리자는 "얌 차례"인 안건, 비서는 지금 자기 차례인 안건.
export function mineFilter(viewer) {
  if (viewer === 'admin') return {
    sql:"t.decision IS NULL AND (d.phase='complete' OR (d.phase IS NULL AND NOT EXISTS (SELECT 1 FROM json_each(t.assignees) a WHERE NOT EXISTS (SELECT 1 FROM collab_replies r WHERE r.topic_id=t.id AND r.author=a.value))))",
    args:[],
  };
  return {
    sql:"t.decision IS NULL AND ((d.phase IS NULL AND EXISTS (SELECT 1 FROM json_each(t.assignees) WHERE value=?) AND NOT EXISTS (SELECT 1 FROM collab_replies r WHERE r.topic_id=t.id AND r.author=?)) OR (d.phase IN ('draft','review') AND EXISTS (SELECT 1 FROM json_each(t.assignees) WHERE value=?) AND NOT EXISTS (SELECT 1 FROM collab_loop_entries e WHERE e.topic_id=t.id AND e.round_no=d.round_no AND e.phase=d.phase AND e.author=?)) OR (d.phase='synthesis' AND d.lead=?))",
    args:[viewer,viewer,viewer,viewer,viewer],
  };
}

// 지금 누가 답해야 하는지. 'admin'은 얌.
export function waitingFor(loop, assignees, doneAuthors) {
  if (loop.phase === 'complete') return ['admin'];
  if (loop.phase === 'synthesis') return [loop.lead];
  return assignees.filter(a => !doneAuthors.includes(a));
}

export async function loadRounds(DB, shown, viewer) {
  if (!shown.length) return new Map();
  const params = shown.map(row => row.id), marks = params.map(() => '?').join(',');
  const [rs, visible, current] = await DB.batch([
    DB.prepare("SELECT topic_id,lead,round_no,phase,started_at,updated_at FROM collab_loops WHERE topic_id IN ("+marks+")").bind(...params),
    // 진행 중인 라운드의 초안 단계에서는 비서가 남의 초안을 못 본다. 지난 라운드 글은 모두 보인다.
    DB.prepare("SELECT e.topic_id,e.round_no,e.phase,e.author,e.peer,e.body,e.created_at FROM collab_loop_entries e JOIN collab_loops d ON d.topic_id=e.topic_id WHERE e.topic_id IN ("+marks+") AND (NOT (e.round_no=d.round_no AND d.phase='draft' AND e.phase='draft') OR ?='admin' OR e.author=?) ORDER BY e.round_no,e.created_at,e.author").bind(...params,viewer,viewer),
    DB.prepare("SELECT e.topic_id,e.author FROM collab_loop_entries e JOIN collab_loops d ON d.topic_id=e.topic_id AND e.round_no=d.round_no AND e.phase=d.phase WHERE e.topic_id IN ("+marks+")").bind(...params),
  ]);
  const done = new Map();
  for (const r of current.results) done.set(r.topic_id, [...(done.get(r.topic_id)||[]), r.author]);
  const byTopic = new Map();
  for (const { topic_id, ...loop } of rs.results) {
    const rounds = [];
    for (let n = 1; n <= loop.round_no; n++) rounds.push({ round_no:n, entries:[], final_text:null, answer:null });
    byTopic.set(topic_id, { ...loop, rounds });
  }
  for (const { topic_id, round_no, ...e } of visible.results) {
    const round = byTopic.get(topic_id)?.rounds[round_no-1];
    if (!round) continue;
    if (e.phase === 'synthesis') round.final_text = { ...parseFinal(e.body), author:e.author, created_at:e.created_at };
    else if (e.phase === 'answer') round.answer = { body:e.body, created_at:e.created_at };
    else round.entries.push(e);
  }
  for (const item of shown) {
    const loop = byTopic.get(item.id);
    if (!loop) continue;
    const now = loop.rounds[loop.round_no-1];
    // 예전 응답 모양(entries, final_text)은 진행 중인 라운드 기준으로 유지한다.
    loop.entries = now.entries;
    loop.final_text = now.final_text;
    loop.question = now.final_text?.question || null;
    loop.waiting = item.decision ? [] : waitingFor(loop, JSON.parse(item.assignees), done.get(item.id)||[]);
  }
  return byTopic;
}

export async function roundWrite(DB, viewer, input, at) {
  const { id, action, phase, request_id } = input;
  const topic = await DB.prepare('SELECT assignees,decision FROM collab_topics WHERE id=?').bind(id).first();
  if (!topic) return fail('안건이 없어요.',404);
  const assignees = JSON.parse(topic.assignees);

  if (action==='start-round') {
    if (viewer!=='admin') return fail('관리자만 토론을 열 수 있어요.',403);
    if (topic.decision || assignees.length<2 || !assignees.includes(input.lead)) return fail('두 명 이상의 참가자와 정리 담당이 필요해요.');
    await DB.prepare("INSERT INTO collab_loops(topic_id,lead,round_no,phase,started_at,updated_at) SELECT id,?,1,'draft',?,? FROM collab_topics WHERE id=? AND decision IS NULL ON CONFLICT(topic_id) DO NOTHING").bind(input.lead,at,at,id).run();
    const opened = await DB.prepare('SELECT phase,round_no FROM collab_loops WHERE topic_id=?').bind(id).first();
    return opened ? json({ id, phase:opened.phase, round:opened.round_no }) : fail('토론을 열 수 없는 안건이에요.',409);
  }

  if (action!=='answer' && !assignees.includes(viewer)) return fail('참가 비서만 이 차례에 답할 수 있어요.',403);
  if (!keyOk(request_id)) return fail('요청 번호가 필요해요.');
  const d = await DB.prepare('SELECT * FROM collab_loops WHERE topic_id=?').bind(id).first();
  if (!d) return fail('아직 토론이 시작되지 않았어요.',409);
  const state = async () => {
    const now = await DB.prepare('SELECT phase,round_no FROM collab_loops WHERE topic_id=?').bind(id).first();
    return json({ id, phase:now.phase, round:now.round_no });
  };

  // 얌의 답: 이번 라운드 질문에 답하면 다음 라운드가 초안부터 열린다.
  if (action==='answer') {
    if (viewer!=='admin') return fail('얌만 답할 수 있어요.',403);
    const prior = await DB.prepare("SELECT round_no FROM collab_loop_entries WHERE topic_id=? AND phase='answer' AND request_id=?").bind(id,request_id).first();
    if (prior) return state();
    const body = clean(input.body,3000);
    if (!body) return fail('답을 입력해주세요.');
    if (input.lead !== undefined && input.lead !== null && input.lead !== '' && !assignees.includes(input.lead)) return fail('정리 담당은 참가 비서 중에서 골라주세요.');
    if (topic.decision) return fail('이미 확정된 안건이에요.',409);
    if (d.phase!=='complete') return fail('비서들의 정리가 끝난 뒤에 답할 수 있어요.',409);
    const lead = input.lead || d.lead;
    const [written] = await DB.batch([
      DB.prepare("INSERT INTO collab_loop_entries(topic_id,round_no,phase,author,peer,body,request_id,created_at) SELECT d.topic_id,d.round_no,'answer','admin',NULL,?,?,? FROM collab_loops d JOIN collab_topics t ON t.id=d.topic_id WHERE d.topic_id=? AND d.round_no=? AND d.phase='complete' AND t.decision IS NULL ON CONFLICT DO NOTHING")
        .bind(body,request_id,at,id,d.round_no),
      DB.prepare("UPDATE collab_loops SET round_no=round_no+1, phase='draft', lead=?, updated_at=? WHERE topic_id=? AND round_no=? AND phase='complete' AND EXISTS (SELECT 1 FROM collab_loop_entries e WHERE e.topic_id=collab_loops.topic_id AND e.round_no=collab_loops.round_no AND e.phase='answer' AND e.request_id=?)")
        .bind(lead,at,id,d.round_no,request_id),
    ]);
    if (written.meta.changes!==1) return fail('이미 답했거나 지금은 답할 차례가 아니에요.',409);
    return state();
  }

  if (action==='synthesize') {
    if (viewer!==d.lead) return fail('정리 담당만 권고안을 저장할 수 있어요.',403);
    const replay = await DB.prepare("SELECT 1 FROM collab_loop_entries WHERE topic_id=? AND phase='synthesis' AND request_id=?").bind(id,request_id).first();
    if (replay) return state();
    const recommendation = clean(input.recommendation,1600), reasons = clean(input.reasons,1600), tests = clean(input.tests,1000);
    const question = clean(input.question ?? input.open_question,800);
    if (!recommendation || !reasons || !tests || !question) return fail('권고안, 이유, 확인할 테스트, 얌에게 물을 질문을 각각 입력해주세요.');
    const final = JSON.stringify({ recommendation,reasons,tests,question });
    const [written] = await DB.batch([
      DB.prepare("INSERT INTO collab_loop_entries(topic_id,round_no,phase,author,peer,body,request_id,created_at) SELECT d.topic_id,d.round_no,'synthesis',?,NULL,?,?,? FROM collab_loops d JOIN collab_topics t ON t.id=d.topic_id WHERE d.topic_id=? AND d.phase='synthesis' AND d.lead=? AND t.decision IS NULL ON CONFLICT DO NOTHING")
        .bind(viewer,final,request_id,at,id,viewer),
      DB.prepare("UPDATE collab_loops SET phase='complete', updated_at=? WHERE topic_id=? AND phase='synthesis' AND EXISTS (SELECT 1 FROM collab_loop_entries e WHERE e.topic_id=collab_loops.topic_id AND e.round_no=collab_loops.round_no AND e.phase='synthesis' AND e.request_id=?)")
        .bind(at,id,request_id),
    ]);
    if (written.meta.changes!==1) return fail('권고안을 저장할 차례가 아니에요.',409);
    return state();
  }

  if (action!=='round-entry' || !['draft','review'].includes(phase)) return fail('지원하지 않는 차례예요.');
  const body = clean(input.body,3000);
  let peer = null;
  if (!body) return fail('의견을 입력해주세요.');
  if (phase==='review') {
    peer = input.peer;
    if (!assignees.includes(peer) || peer===viewer) return fail('검토할 다른 비서를 선택해주세요.');
    const written = await DB.prepare("SELECT 1 FROM collab_loop_entries WHERE topic_id=? AND round_no=? AND phase='draft' AND author=?").bind(id,d.round_no,peer).first();
    if (!written) return fail('검토할 초안이 아직 없어요.',409);
  }
  const [written] = await DB.batch([
    DB.prepare("INSERT INTO collab_loop_entries(topic_id,round_no,phase,author,peer,body,request_id,created_at) SELECT d.topic_id,d.round_no,d.phase,?,?,?,?,? FROM collab_loops d JOIN collab_topics t ON t.id=d.topic_id WHERE d.topic_id=? AND d.phase=? AND t.decision IS NULL ON CONFLICT DO NOTHING")
      .bind(viewer,peer,body,request_id,at,id,phase),
    DB.prepare("UPDATE collab_loops SET phase=CASE phase WHEN 'draft' THEN 'review' ELSE 'synthesis' END, updated_at=? WHERE topic_id=? AND phase=? AND NOT EXISTS (SELECT 1 FROM collab_topics t,json_each(t.assignees) a WHERE t.id=collab_loops.topic_id AND NOT EXISTS (SELECT 1 FROM collab_loop_entries e WHERE e.topic_id=t.id AND e.round_no=collab_loops.round_no AND e.phase=collab_loops.phase AND e.author=a.value))")
      .bind(at,id,phase),
  ]);
  if (written.meta.changes!==1) {
    const prior = await DB.prepare('SELECT request_id FROM collab_loop_entries WHERE topic_id=? AND round_no=? AND phase=? AND author=?').bind(id,d.round_no,phase,viewer).first();
    if (prior?.request_id!==request_id) return fail('이미 의견을 냈거나 현재 차례가 아니에요.',409);
  }
  return state();
}
