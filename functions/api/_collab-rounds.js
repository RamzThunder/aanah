// Turns for the opt-in assistant discussion. Legacy topics/replies are left intact.
import { json } from './_lib.js';
export const roundSchema = [
  "CREATE TABLE IF NOT EXISTS collab_rounds (topic_id INTEGER PRIMARY KEY REFERENCES collab_topics(id), lead TEXT NOT NULL, phase TEXT NOT NULL CHECK(phase IN ('draft','review','synthesis','complete')), started_at INTEGER NOT NULL, final_at INTEGER, final_text TEXT, final_request_id TEXT)",
  "CREATE TABLE IF NOT EXISTS collab_round_entries (topic_id INTEGER NOT NULL REFERENCES collab_rounds(topic_id), phase TEXT NOT NULL CHECK(phase IN ('draft','review')), author TEXT NOT NULL, peer TEXT, body TEXT NOT NULL, request_id TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(topic_id,phase,author)) WITHOUT ROWID",
];
const fail = (error, status=400) => json({ error }, status);
const clean = (s, max) => typeof s === 'string' && s.trim().length && s.trim().length <= max ? s.trim() : '';
const keyOk = s => typeof s === 'string' && /^[A-Za-z0-9_-]{8,80}$/.test(s);

export function mineFilter(viewer) {
  if (viewer === 'admin') return {
    sql:"t.decision IS NULL AND (d.phase='complete' OR (d.phase IS NULL AND NOT EXISTS (SELECT 1 FROM json_each(t.assignees) a WHERE NOT EXISTS (SELECT 1 FROM collab_replies r WHERE r.topic_id=t.id AND r.author=a.value))))",
    args:[],
  };
  return {
    sql:"t.decision IS NULL AND ((d.phase IS NULL AND EXISTS (SELECT 1 FROM json_each(t.assignees) WHERE value=?) AND NOT EXISTS (SELECT 1 FROM collab_replies r WHERE r.topic_id=t.id AND r.author=?)) OR (d.phase IN ('draft','review') AND EXISTS (SELECT 1 FROM json_each(t.assignees) WHERE value=?) AND NOT EXISTS (SELECT 1 FROM collab_round_entries e WHERE e.topic_id=t.id AND e.phase=d.phase AND e.author=?)) OR (d.phase='synthesis' AND d.lead=?))",
    args:[viewer,viewer,viewer,viewer,viewer],
  };
}

export async function loadRounds(DB, shown, viewer) {
  if (!shown.length) return new Map();
  const params = shown.map(row => row.id), marks = params.map(() => '?').join(',');
  const [rs, esVisible, es] = await DB.batch([
    DB.prepare("SELECT topic_id,lead,phase,started_at,final_at,final_text FROM collab_rounds WHERE topic_id IN ("+marks+")").bind(...params),
    DB.prepare("SELECT e.topic_id,e.phase,e.author,e.peer,e.body,e.created_at FROM collab_round_entries e JOIN collab_rounds d ON d.topic_id=e.topic_id WHERE e.topic_id IN ("+marks+") AND (d.phase<>'draft' OR ?='admin' OR e.author=?) ORDER BY e.created_at,e.author").bind(...params,viewer,viewer),
    DB.prepare("SELECT e.topic_id,e.phase,e.author FROM collab_round_entries e JOIN collab_rounds d ON d.topic_id=e.topic_id WHERE e.topic_id IN ("+marks+") AND e.phase=d.phase").bind(...params),
  ]);
  const done = new Map();
  for (const record of es.results) {
    const list = done.get(record.topic_id) || [];
    list.push(record.author);
    done.set(record.topic_id,list);
  }
  const byTopic = new Map(rs.results.map(({topic_id,...v})=>[topic_id,{...v,entries:[],waiting:[]}]));
  for (const {topic_id,...entry} of esVisible.results) byTopic.get(topic_id)?.entries.push(entry);
  for (const item of shown) {
    const round = byTopic.get(item.id);
    if (!round) continue;
    round.waiting = round.phase==='complete' ? [] : round.phase==='synthesis' ? [round.lead] :
      JSON.parse(item.assignees).filter(author=>!(done.get(item.id)||[]).includes(author));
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
    await DB.prepare("INSERT INTO collab_rounds(topic_id,lead,phase,started_at) SELECT id,?,'draft',? FROM collab_topics WHERE id=? AND decision IS NULL ON CONFLICT(topic_id) DO NOTHING").bind(input.lead,at,id).run();
    const opened = await DB.prepare('SELECT phase FROM collab_rounds WHERE topic_id=?').bind(id).first();
    return opened ? json({ id, phase:opened.phase }) : fail('토론을 열 수 없는 안건이에요.',409);
  }
  if (!assignees.includes(viewer)) return fail('참가 비서만 이 차례에 답할 수 있어요.',403);
  if (!keyOk(request_id)) return fail('요청 번호가 필요해요.');
  const d = await DB.prepare('SELECT * FROM collab_rounds WHERE topic_id=?').bind(id).first();
  if (!d) return fail('아직 토론이 시작되지 않았어요.',409);
  if (action==='synthesize') {
    if (viewer!==d.lead) return fail('정리 담당만 권고안을 저장할 수 있어요.',403);
    if (d.final_request_id===request_id) return json({ id, phase:'complete' });
    const recommendation = clean(input.recommendation,1600), reasons = clean(input.reasons,1600), tests = clean(input.tests,1000);
    const openQuestion = clean(input.open_question,800);
    if (!recommendation || !reasons || !tests || (input.open_question && !openQuestion)) return fail('권고안, 이유, 확인할 테스트를 각각 입력해주세요.');
    const final = JSON.stringify({ recommendation,reasons,tests,open_question:openQuestion });
    const update = await DB.prepare("UPDATE collab_rounds SET phase='complete',final_text=?,final_at=?,final_request_id=? WHERE topic_id=? AND lead=? AND phase='synthesis' AND EXISTS (SELECT 1 FROM collab_topics t WHERE t.id=topic_id AND t.decision IS NULL)").bind(final,at,request_id,id,viewer).run();
    if (update.meta.changes===1) return json({ id, phase:'complete' });
    const current = await DB.prepare('SELECT final_request_id FROM collab_rounds WHERE topic_id=?').bind(id).first();
    return current?.final_request_id===request_id ? json({ id, phase:'complete' }) : fail('권고안을 저장할 차례가 아니에요.',409);
  }
  if (!['draft','review'].includes(phase)) return fail('지원하지 않는 차례예요.');
  const body = clean(input.body,3000);
  let peer = null;
  if (!body) return fail('의견을 입력해주세요.');
  if (phase==='review') {
    peer = input.peer;
    if (!assignees.includes(peer) || peer===viewer) return fail('검토할 다른 비서를 선택해주세요.');
    const written = await DB.prepare("SELECT 1 FROM collab_round_entries WHERE topic_id=? AND phase='draft' AND author=?").bind(id,peer).first();
    if (!written) return fail('검토할 초안이 아직 없어요.',409);
  }
  const [written] = await DB.batch([
    DB.prepare("INSERT INTO collab_round_entries(topic_id,phase,author,peer,body,request_id,created_at) SELECT d.topic_id,d.phase,?,?,?,?,? FROM collab_rounds d JOIN collab_topics t ON t.id=d.topic_id WHERE d.topic_id=? AND d.phase=? AND t.decision IS NULL ON CONFLICT(topic_id,phase,author) DO NOTHING")
      .bind(viewer,peer,body,request_id,at,id,phase),
    DB.prepare("UPDATE collab_rounds SET phase=CASE phase WHEN 'draft' THEN 'review' ELSE 'synthesis' END WHERE topic_id=? AND phase=? AND NOT EXISTS (SELECT 1 FROM collab_topics t,json_each(t.assignees) a WHERE t.id=collab_rounds.topic_id AND NOT EXISTS (SELECT 1 FROM collab_round_entries e WHERE e.topic_id=t.id AND e.phase=collab_rounds.phase AND e.author=a.value))")
      .bind(id,phase),
  ]);
  if (written.meta.changes!==1) {
    const prior = await DB.prepare('SELECT request_id FROM collab_round_entries WHERE topic_id=? AND phase=? AND author=?').bind(id,phase,viewer).first();
    if (prior?.request_id!==request_id) return fail('이미 의견을 냈거나 현재 차례가 아니에요.',409);
  }
  const current = await DB.prepare('SELECT phase FROM collab_rounds WHERE topic_id=?').bind(id).first();
  return json({ id, phase:current.phase });
}

