// 비서실 휴지통. 얌(관리자)만 쓴다.
//   휴지통으로(trash) → 목록·비서 화면·차례 주소에서 모두 빠진다. 글과 댓글은 그대로 남는다.
//   되살리기(restore) → 원래 자리로 돌아온다.
//   완전 삭제(purge) → 휴지통에 있는 글만, 댓글·라운드·연결 기록까지 모두 지운다. 되돌릴 수 없다.
// 원래 글 표(collab_topics)는 고치지 않고, 휴지통 표(collab_trash)에 글 번호만 적어 둔다.
import { json } from './_lib.js';

export const trashSchema = [
  "CREATE TABLE IF NOT EXISTS collab_trash (topic_id INTEGER PRIMARY KEY, at INTEGER NOT NULL)",
];

// 다른 쿼리에 붙여 쓰는 조건. alias는 글 표의 별칭(t 등).
export const notTrashed = alias => `NOT EXISTS (SELECT 1 FROM collab_trash x WHERE x.topic_id=${alias}.id)`;

export async function isTrashed(DB, id) {
  return Boolean(await DB.prepare('SELECT 1 FROM collab_trash WHERE topic_id=?').bind(id).first());
}

// 관리 화면 메뉴의 휴지통 목록. 최근에 지운 것부터 50개.
export async function loadTrash(DB) {
  const { results } = await DB.prepare(
    'SELECT t.id,t.title,t.author,t.created_at,x.at AS trashed_at FROM collab_trash x JOIN collab_topics t ON t.id=x.topic_id ORDER BY x.at DESC LIMIT 50'
  ).all();
  return results;
}

const fail = (error, status = 400) => json({ error }, status);

export async function trashWrite(DB, action, id, at) {
  if (action === 'trash') {
    const row = await DB.prepare('INSERT INTO collab_trash(topic_id,at) SELECT id,? FROM collab_topics WHERE id=? ON CONFLICT(topic_id) DO NOTHING RETURNING topic_id').bind(at, id).first();
    if (row) return json({ id });
    return await isTrashed(DB, id) ? json({ id }) : fail('없는 글이에요.', 404);
  }
  if (action === 'restore') {
    const result = await DB.prepare('DELETE FROM collab_trash WHERE topic_id=?').bind(id).run();
    return result.meta.changes === 1 ? json({ id }) : fail('휴지통에 없는 글이에요.', 409);
  }
  // 완전 삭제: 휴지통에 있는 글만. 딸린 기록을 먼저 지우고 글을 지운 뒤 휴지통 줄을 마지막에 지운다(한 번에 처리).
  // 그래서 휴지통 표에는 글 표 참조(외래 키)를 걸지 않았다.
  if (!await isTrashed(DB, id)) return fail('휴지통에 있는 글만 완전히 지울 수 있어요.', 409);
  const inTrash = 'AND EXISTS (SELECT 1 FROM collab_trash WHERE topic_id=?)';
  await DB.batch([
    'DELETE FROM collab_browser_keys WHERE topic_id=? ' + inTrash,
    'DELETE FROM collab_loop_entries WHERE topic_id=? ' + inTrash,
    'DELETE FROM collab_loops WHERE topic_id=? ' + inTrash,
    'DELETE FROM collab_round_entries WHERE topic_id=? ' + inTrash,
    'DELETE FROM collab_rounds WHERE topic_id=? ' + inTrash,
    'DELETE FROM collab_replies WHERE topic_id=? ' + inTrash,
    'DELETE FROM collab_topics WHERE id=? ' + inTrash,
  ].map(sql => DB.prepare(sql).bind(id, id)).concat(DB.prepare('DELETE FROM collab_trash WHERE topic_id=?').bind(id)));
  return json({ id, purged: true });
}
