// Scoped automation endpoint for 땃. This credential cannot enter either admin API.
import { db, json, sha256 } from './_lib.js';
import { ensureCollabSchema, readInput } from './admin/collab.js';

const KEY = /^[a-f0-9]{64}$/;
const INITIAL = ['new','seen'];
const asText = (s, max) => typeof s === 'string' && s.trim().length <= max ? s.trim() : '';
const fail = (error, status = 400) => json({ error }, status);

async function allowed(request, env) {
  const token = /^Bearer ([a-f0-9]{64})$/.exec(request.headers.get('authorization') || '')?.[1];
  if (!token) return false;
  const computed = await sha256(token);
  let diff = 0;
  for (let i = 0; i < 64; ++i) diff |= computed.charCodeAt(i) ^ env.REQUEST_TRIAGE_TTAT_SHA256.charCodeAt(i);
  return diff === 0;
}

export async function onRequest({ request, env }) {
  if (!env.DB || !KEY.test(env.REQUEST_TRIAGE_TTAT_SHA256 || '')) return fail('요청함 자동 확인이 연결되지 않았어요.', 503);
  if (!['GET','POST'].includes(request.method)) return fail('지원하지 않는 요청이에요.', 405);
  if (!(await allowed(request, env))) return fail('요청함 자동 확인 권한이 없어요.', 401);
  const url = new URL(request.url), origin = request.headers.get('origin');
  if (origin && origin !== url.origin) return fail('허용되지 않은 요청이에요.', 403);
  try {
    const DB = await db(env);
    if (request.method === 'GET') {
      if (url.searchParams.get('recommendations') === '1') {
        if (env.COLLAB_ENABLED !== '1') return json({ recommendations: [] });
        await ensureCollabSchema(DB);
        const { results } = await DB.prepare(`SELECT r.id, t.id AS collab_topic_id, t.title, l.round_no,
          json_extract(e.body, '$.recommendation') AS recommendation, json_extract(e.body, '$.reasons') AS reasons
          FROM request_triage q JOIN requests r ON r.id=q.request_id AND r.status='discussion'
          JOIN collab_topics t ON t.id=q.collab_topic_id AND t.decision IS NULL
          JOIN collab_loops l ON l.topic_id=t.id AND l.phase='complete'
          JOIN collab_loop_entries e ON e.topic_id=t.id AND e.round_no=l.round_no AND e.phase='synthesis'
          WHERE NOT EXISTS (SELECT 1 FROM collab_trash x WHERE x.topic_id=t.id)
          ORDER BY e.created_at DESC LIMIT 100`).all();
        return json({ recommendations: results });
      }
      const before = url.searchParams.has('before') ? Number(url.searchParams.get('before')) : Number.MAX_SAFE_INTEGER;
      if (!Number.isSafeInteger(before) || before <= 0) return fail('잘못된 목록 위치예요.');
      const { results } = await DB.prepare(`SELECT id, created_at, kind, tool, title, body, CASE WHEN kind='song' THEN link ELSE '' END AS link, status
        FROM requests WHERE id<? AND status IN ('new','seen') ORDER BY id DESC LIMIT 51`).bind(before).all();
      const page = results.slice(0,50);
      return json({ requests: page, next_before: results.length > 50 ? page.at(-1).id : null });
    }

    const input = await readInput(request, 12000);
    const { id, expected, action } = input || {};
    if (!Number.isSafeInteger(id) || id <= 0 || !INITIAL.includes(expected) || !['approval','discussion'].includes(action)) return fail('요청 번호와 현재 상태를 확인해주세요.');
    const note = asText(input.note,1600);
    const title = asText(input.title,100), summary = asText(input.summary,2000);
    if (action === 'approval' && !note) return fail('승인받을 작업안을 넣어주세요.');
    if (action === 'discussion' && (!title || !summary)) return fail('개인정보를 뺀 제목과 논의할 내용을 넣어주세요.');
    if (action === 'discussion' && env.COLLAB_ENABLED !== '1') return fail('비서실이 연결되지 않았어요.', 503);
    const at = Date.now(), source = `request-triage-${id}`;
    const steps = [];
    if (action === 'discussion') {
      await ensureCollabSchema(DB);
      steps.push(
        DB.prepare(`INSERT INTO collab_topics(created_at,author,title,body,assignees,request_id)
          SELECT ?, 'ttat', ?, ?, '["du","mu","ttat"]', ? FROM requests WHERE id=? AND status=?
          ON CONFLICT(author,request_id) DO NOTHING`).bind(at, title, summary, source, id, expected),
        DB.prepare(`INSERT INTO collab_loops(topic_id,lead,round_no,phase,started_at,updated_at)
          SELECT t.id,'ttat',1,'draft',?,? FROM collab_topics t JOIN requests r ON r.id=? AND r.status=?
          WHERE t.author='ttat' AND t.request_id=? AND t.decision IS NULL
          AND NOT EXISTS (SELECT 1 FROM collab_trash x WHERE x.topic_id=t.id)
          ON CONFLICT(topic_id) DO NOTHING`).bind(at, at, id, expected, source),
        DB.prepare(`INSERT INTO request_triage(request_id,note,collab_topic_id,updated_at)
          SELECT r.id,?,t.id,? FROM requests r JOIN collab_topics t ON t.author='ttat' AND t.request_id=?
          WHERE r.id=? AND r.status=? AND t.decision IS NULL
          AND EXISTS (SELECT 1 FROM collab_loops l WHERE l.topic_id=t.id)
          AND NOT EXISTS (SELECT 1 FROM collab_trash x WHERE x.topic_id=t.id)
          ON CONFLICT(request_id) DO UPDATE SET note=excluded.note,collab_topic_id=excluded.collab_topic_id,updated_at=excluded.updated_at`)
          .bind(note || '비서실에서 교차 검토 후 권고안을 정리해요.', at, source, id, expected)
      );
    } else {
      steps.push(DB.prepare(`INSERT INTO request_triage(request_id,note,updated_at) SELECT id,?,? FROM requests
        WHERE id=? AND status=? AND kind='song' ON CONFLICT(request_id) DO UPDATE SET note=excluded.note,
        collab_topic_id=NULL,updated_at=excluded.updated_at`).bind(note,at,id,expected));
    }
    const needsTopic = action === 'discussion' ? 'IS NOT NULL' : 'IS NULL';
    steps.push(DB.prepare(`UPDATE requests SET status=? WHERE id=? AND status=? AND (?='discussion' OR kind='song')
      AND EXISTS (SELECT 1 FROM request_triage t WHERE t.request_id=requests.id AND t.collab_topic_id ${needsTopic})
      RETURNING id,status`).bind(action,id,expected,action));
    const outcomes = await DB.batch(steps);
    if (!outcomes.at(-1).results?.length) return fail('상태가 이미 바뀌었거나 이 분류로 옮길 수 없어요. 다시 확인해주세요.', 409);
    const info = await DB.prepare('SELECT collab_topic_id FROM request_triage WHERE request_id=?').bind(id).first();
    return json({ id, status: action, collab_topic_id: info?.collab_topic_id ?? null });
  } catch {
    return fail('요청함 처리에 실패했어요.', 503);
  }
}
