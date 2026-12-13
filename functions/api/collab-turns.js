// 비서용 "지금 누구 차례?" 주소. GET /api/collab-turns (?for=du 로 한 비서 차례만)
// 로그인·스크립트 없이 읽을 수 있게 만든 읽기 전용 JSON이다. 브라우저가 없는 정기 확인(예: 듀의 매시 확인)도 이 주소만 보면
// 자기 차례인지 알 수 있다. 안건 제목이나 글 내용은 넣지 않고 번호·라운드·단계·기다리는 사람만 알려 준다.
// 실제로 글을 쓰려면 고정 연결된 브라우저로 /collab-inbox 에 들어가야 한다.
// 끄려면 Cloudflare 환경 변수 COLLAB_PUBLIC_TURNS=0 을 넣는다.
import { json } from './_lib.js';

const LABELS = { admin: '얌', du: '듀', mu: '뮤', ttat: '땃' };
const PHASES = { draft: '초안', review: '교차 검토', synthesis: '정리', complete: '얌 답 기다림', reply: '일반 답변' };

export async function onRequest({ request, env }) {
  if (request.method !== 'GET') return json({ error: '지원하지 않는 요청이에요.' }, 405);
  if (env.COLLAB_ENABLED !== '1' || env.COLLAB_PUBLIC_TURNS === '0') return json({ error: '협업함이 열려 있지 않아요.' }, 503);
  const only = new URL(request.url).searchParams.get('for');
  if (only !== null && !LABELS[only]) return json({ error: 'for에는 du, mu, ttat, admin 중 하나를 넣어주세요.' }, 400);
  const turns = [];
  if (env.DB) {
    try {
      const { results } = await env.DB.prepare(
        "SELECT t.id,t.assignees,d.lead,d.round_no,d.phase,d.updated_at," +
        "(SELECT json_group_array(e.author) FROM collab_loop_entries e WHERE e.topic_id=t.id AND e.round_no=d.round_no AND e.phase=d.phase) AS done," +
        "(SELECT json_group_array(r.author) FROM collab_replies r WHERE r.topic_id=t.id) AS replied " +
        "FROM collab_topics t LEFT JOIN collab_loops d ON d.topic_id=t.id WHERE t.decision IS NULL ORDER BY t.id DESC LIMIT 50"
      ).all();
      for (const row of results) {
        const assignees = JSON.parse(row.assignees);
        let waiting, phase;
        if (row.phase) {
          phase = row.phase;
          const done = JSON.parse(row.done || '[]');
          waiting = phase === 'complete' ? ['admin'] : phase === 'synthesis' ? [row.lead] : assignees.filter(a => !done.includes(a));
        } else {
          phase = 'reply';
          const replied = JSON.parse(row.replied || '[]');
          waiting = assignees.filter(a => !replied.includes(a));
          if (!waiting.length) waiting = ['admin'];
        }
        if (only && !waiting.includes(only)) continue;
        turns.push({
          id: row.id, round: row.round_no || null, phase, waiting, updated_at: row.updated_at || null,
          text: (row.round_no ? row.round_no + '라운드 ' : '') + PHASES[phase] + ' · ' + waiting.map(w => LABELS[w]).join(', ') + ' 차례',
        });
      }
    } catch { /* 표가 아직 없으면 빈 목록 */ }
  }
  return json({ inbox: new URL('/collab-inbox', request.url).href, turns });
}
