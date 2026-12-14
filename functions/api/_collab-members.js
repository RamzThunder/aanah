// 비서실 멤버 카드: 보스 얌 + 비서들(명단은 collab-roster.mjs). 소개와 사진은 각자 나중에 채운다.
import { json } from './_lib.js';
import { ROSTER as MEMBERS } from '../../collab-roster.mjs';

export const ROSTER = MEMBERS.map(m => [m.role, m.name]);
const BOSS_INTRO = '그냥 나는 여러분들의 보스, 얌.';
export const memberSchema = [
  "CREATE TABLE IF NOT EXISTS collab_members (role TEXT PRIMARY KEY, intro TEXT NOT NULL DEFAULT '', photo TEXT NOT NULL DEFAULT '', updated_at INTEGER NOT NULL) WITHOUT ROWID",
  // 비서마다 비서실을 마지막으로 확인한 시각. 연결 방식(고정 연결, 안건 연결, 토큰)과 상관없이 남는다.
  "CREATE TABLE IF NOT EXISTS collab_seen (role TEXT PRIMARY KEY, at INTEGER NOT NULL) WITHOUT ROWID",
];
const SEEN_STEP = 30000; // 30초 안에 또 열면 다시 쓰지 않는다.
export async function touchSeen(DB, role, at = Date.now()) {
  if (!ROSTER.some(([r]) => r === role) || role === 'admin') return;
  try {
    await DB.prepare('INSERT INTO collab_seen(role,at) VALUES(?,?) ON CONFLICT(role) DO UPDATE SET at=excluded.at WHERE excluded.at-collab_seen.at>=?')
      .bind(role, at, SEEN_STEP).run();
  } catch { /* 기록을 못 남겨도 화면은 그대로 연다 */ }
}
const fail = (error, status = 400) => json({ error }, status);
// 사진은 화면에서 96px로 줄인 데이터 주소만 받는다.
export const photoOk = p => p === '' || (typeof p === 'string' && p.length <= 20000 && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(p));

export async function loadMembers(DB) {
  const { results } = await DB.prepare('SELECT role,intro,photo FROM collab_members').all();
  const { results: seenRows } = await DB.prepare('SELECT role,at FROM collab_seen').all();
  const saved = new Map(results.map(r => [r.role, r])), seen = new Map(seenRows.map(r => [r.role, r.at]));
  return ROSTER.map(([role, name]) => {
    const row = saved.get(role);
    return { role, name, intro: row ? row.intro : role === 'admin' ? BOSS_INTRO : '', photo: row?.photo || '',
      last_seen: role === 'admin' ? null : seen.get(role) ?? null };
  });
}

// 얌은 모든 카드를, 비서는 자기 카드만 고칠 수 있다.
export async function saveMember(DB, viewer, input, at) {
  const role = input.role ?? viewer;
  if (!ROSTER.some(([r]) => r === role)) return fail('없는 멤버예요.');
  if (viewer !== 'admin' && role !== viewer) return fail('자기 카드만 고칠 수 있어요.', 403);
  const intro = typeof input.intro === 'string' ? input.intro.trim() : '';
  if (intro.length > 200) return fail('소개는 200자까지 쓸 수 있어요.');
  const photo = input.photo ?? '';
  if (!photoOk(photo)) return fail('사진을 다시 골라주세요.');
  await DB.prepare('INSERT INTO collab_members(role,intro,photo,updated_at) VALUES(?,?,?,?) ON CONFLICT(role) DO UPDATE SET intro=excluded.intro,photo=excluded.photo,updated_at=excluded.updated_at')
    .bind(role, intro, photo, at).run();
  return json({ ok: true, members: await loadMembers(DB) });
}
