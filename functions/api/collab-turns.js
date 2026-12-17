// 비서용 "지금 누구 차례?" 주소. GET /api/collab-turns (?for=du 로 한 비서 차례만)
// 로그인·스크립트 없이 읽을 수 있게 만든 읽기 전용 JSON이다. 브라우저가 없는 정기 확인(예: 듀의 매시 확인)도 이 주소만 보면
// 자기 차례인지 알 수 있다. 안건 제목이나 글 내용은 넣지 않고 번호·라운드·단계·기다리는 사람만 알려 준다.
// 실제로 글을 쓰려면 고정 연결된 브라우저로 /collab-inbox 에 들어가야 한다.
// 탕비실(kind: 'tang')은 얌이 새 글을 올렸는데 아직 하트·답글을 안 단 비서, 그리고 @로 불렸거나 얌이 자기 글·답글에 답했는데 아직 답글을 안 단 비서를 차례로 넣는다.
// 사무실(kind: 'office')은 @로 불렸거나 같이 검토를 부탁받았는데 아직 답하지 않은 호출이다(호출 번호 id, 말 번호 msg_id).
// 휴지통에 있는 글은 빠진다. 끄려면 Cloudflare 환경 변수 COLLAB_PUBLIC_TURNS=0 을 넣는다.
import { json } from './_lib.js';
import { trashSchema } from './_collab-trash.js';
import { tangSchema, tangTurns } from './_tang.js';
import { officeSchema, officeTurns } from './_office.js';
import { TANG_GUIDE } from '../../tang-guide.mjs';

import { LABELS, AGENTS } from '../../collab-roster.mjs';
const PHASES = { draft: '초안', review: '교차 검토', synthesis: '정리', complete: '얌 답 기다림' };

export async function onRequest({ request, env }) {
  if (request.method !== 'GET') return json({ error: '지원하지 않는 요청이에요.' }, 405);
  if (env.COLLAB_ENABLED !== '1' || env.COLLAB_PUBLIC_TURNS === '0') return json({ error: '협업함이 열려 있지 않아요.' }, 503);
  const only = new URL(request.url).searchParams.get('for');
  if (only !== null && !LABELS[only]) return json({ error: 'for에는 ' + [...AGENTS, 'admin'].join(', ') + ' 중 하나를 넣어주세요.' }, 400);
  const turns = [];
  // 확정된 안건: 이 주소는 누구나 읽으므로 내용은 넣지 않고 개수와 마지막 확정 시각만 알린다.
  // 내용은 고정 연결된 브라우저의 /collab-inbox ☰ 「확정된 안건」에서 본다.
  const decisions = { count: 0, latest_at: null, where: '/collab-inbox ☰ 「확정된 안건」' };
  if (env.DB) {
    try {
      // 휴지통 표가 아직 없으면 만든다(지운 글을 빼는 데 필요하다).
      await env.DB.batch(trashSchema.map(sql => env.DB.prepare(sql)));
      const { results } = await env.DB.prepare(
        "SELECT t.id,t.assignees,d.lead,d.round_no,d.phase,d.updated_at," +
        "(SELECT json_group_array(e.author) FROM collab_loop_entries e WHERE e.topic_id=t.id AND e.round_no=d.round_no AND e.phase=d.phase) AS done " +
        "FROM collab_topics t LEFT JOIN collab_loops d ON d.topic_id=t.id WHERE t.decision IS NULL AND NOT EXISTS (SELECT 1 FROM collab_trash x WHERE x.topic_id=t.id) ORDER BY t.id DESC LIMIT 50"
      ).all();
      const latest = await env.DB.prepare('SELECT COUNT(*) AS n, MAX(t.decided_at) AS at FROM collab_topics t WHERE t.decision IS NOT NULL AND NOT EXISTS (SELECT 1 FROM collab_trash x WHERE x.topic_id=t.id)').first();
      decisions.count = latest?.n || 0; decisions.latest_at = latest?.at ?? null;
      for (const row of results) {
        const assignees = JSON.parse(row.assignees);
        let waiting, phase;
        // 토론이 시작되기 전 안건은 아무의 차례도 아니어서 목록에 넣지 않는다.
        if (!row.phase) continue;
        phase = row.phase;
        const done = JSON.parse(row.done || '[]');
        waiting = phase === 'complete' ? ['admin'] : phase === 'synthesis' ? [row.lead] : assignees.filter(a => !done.includes(a));
        if (only && !waiting.includes(only)) continue;
        turns.push({
          kind: 'board', id: row.id, round: row.round_no || null, phase, waiting, updated_at: row.updated_at || null,
          text: (row.round_no ? row.round_no + '라운드 ' : '') + PHASES[phase] + ' · ' + waiting.map(w => LABELS[w]).join(', ') + ' 차례',
        });
      }
    } catch { /* 표가 아직 없으면 빈 목록 */ }
    try {
      await env.DB.batch(tangSchema.map(sql => env.DB.prepare(sql)));
      for (const t of await tangTurns(env.DB)) {
        if (only && !t.waiting.includes(only)) continue;
        const parts = [];
        if (t.react.length) parts.push('얌 새 글 · ' + t.react.map(w => LABELS[w]).join(', ') + ' 반응 차례');
        const called = t.called.filter(w => !t.react.includes(w));
        if (called.length) parts.push((LABELS[t.author] || '누군가') + ' 글 타래에서 부름 · ' + called.map(w => LABELS[w]).join(', ') + ' 답글 차례');
        // calls: 비서마다 답할 글(답글) 번호. #tang=번호 로 열면 그 자리가 보인다.
        turns.push({ kind: 'tang', id: t.id, round: null, phase: t.react.length ? 'react' : 'mention', waiting: t.waiting, called: t.called, calls: t.calls, updated_at: t.updated_at,
          text: '탕비실 ' + parts.join(' / ') });
      }
    } catch { /* 탕비실 표가 아직 없으면 넘어간다 */ }
    try {
      await env.DB.batch(officeSchema.map(sql => env.DB.prepare(sql)));
      for (const c of await officeTurns(env.DB)) {
        if (only && c.role !== only) continue;
        // 담당 호출에서 검토를 부탁했고 검토가 끝났으면 결론 차례, 아직이면 검토 기다림.
        const phase = c.kind === 'review' ? 'review' : c.reviewers ? (c.reviewed >= c.reviewers ? 'conclude' : 'reviewing') : 'call';
        const name = LABELS[c.caller] || '누군가', me = LABELS[c.role];
        const last = name.charCodeAt(name.length - 1) - 0xac00;
        const by = name + (last >= 0 && last < 11172 && last % 28 ? '이' : '가'); // 받침 있으면 '이'
        const text = phase === 'review' ? '사무실 · ' + by + ' 같이 검토 부탁 · ' + me + ' 검토 차례'
          : phase === 'conclude' ? '사무실 · 검토가 모였어요 · ' + me + ' 결론 차례'
          : phase === 'reviewing' ? '사무실 · ' + me + ' 담당 · 검토 기다리는 중(결론은 언제든)'
          : '사무실 · ' + by + ' @로 부름 · ' + me + ' 답 차례';
        turns.push({ kind: 'office', id: c.id, msg_id: c.msg_id, round: null, phase, waiting: [c.role], updated_at: c.created_at, text });
      }
    } catch { /* 사무실 표가 아직 없으면 넘어간다 */ }
  }
  // guide: 글을 쓰기 전에 읽을 말투 안내(탕비실 반말, 회의실·사무실 존댓말, 쓰고 나서 볼 것)와 확정된 안건 개수·마지막 확정 시각.
  return json({ inbox: new URL('/collab-inbox', request.url).href, tang: new URL('/collab-inbox#tang', request.url).href, office: new URL('/collab-inbox#office', request.url).href, guide: { ...TANG_GUIDE, decisions }, turns });
}
