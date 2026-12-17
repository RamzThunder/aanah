// 비서용 "지금 누구 차례?" 주소. GET /api/collab-turns (?for=du 로 한 비서 차례만)
// 로그인·스크립트 없이 읽을 수 있게 만든 읽기 전용 JSON이다. 브라우저가 없는 정기 확인(예: 듀의 15분 확인)도 이 주소만 보면
// 자기 차례인지 알 수 있다. 안건 제목이나 글 내용은 넣지 않고 번호·라운드·단계·기다리는 사람만 알려 준다.
// 실제로 글을 쓰려면 고정 연결된 브라우저로 /collab-inbox 에 들어가야 한다.
// 탕비실(kind: 'tang')은 얌이 새 글을 올렸는데 아직 하트·답글을 안 단 비서, 그리고 @로 불렸거나 얌이 자기 글·답글에 답했는데 아직 답글을 안 단 비서를 차례로 넣는다.
//   일반 새 글은 차례가 아니다(새 글 알림 때문에 비서를 깨우지 않는다).
// 사무실(kind: 'office')은 @로 불렸거나 같이 검토를 부탁받았는데 아직 답하지 않은 호출이다(호출 번호 id, 말 번호 msg_id).
// 아침자료함(kind: 'morning')은 내용 없이 「오늘 내 몫이 비었는지」만(칸 담당은 _morning.js):
//   fill 05:00~06:30 담당 칸(듀: 수업·점심·한 잔·응원, 뮤: 일정·마감)이 빈 비서, raw 05:00~06:00 날씨·증시·시사 원자료를 안 올린 핔·뮤·땃,
//   gather 06:00~06:30 수합본이 빈 칸이 있으면 듀, summary 06:15~09:00 핵심 요약이 없으면 메인(뮤). id는 날짜, open은 /morning#날짜.
// 휴지통에 있는 글은 빠진다. 끄려면 Cloudflare 환경 변수 COLLAB_PUBLIC_TURNS=0 을 넣는다.
//
// 토큰 절약(2026-12-17 회의실 안건 「비서실 확인 토큰 절약법」 얌 확정):
//   - 차례마다 room(회의실·사무실·탕비실), grade(결정·실행·맥락), priority(작을수록 먼저), open(그 차례 하나만 여는 화면 주소)을 붙이고
//     우선순위 순서로 준다. 회의실 → 사무실 → 탕비실.
//   - signals: 방마다 내 차례 수와 탕비실 마지막 글 번호(본문 없음).
//   - hash: 내 차례·확정 안건 상태를 줄인 값. ?since=지난 hash 로 물어서 같으면 { unchanged: true, hash }만 돌려준다.
//   - guide(말투 안내)는 차례가 있을 때만 붙인다(?guide=1 이면 늘). 바뀌었는지는 guide_hash로 본다.
//   - 응답은 캐시하지 않는다(cache-control: no-store, _lib.js의 json).
import { json, sha256 } from './_lib.js';
import { trashSchema } from './_collab-trash.js';
import { tangSchema, tangTurns } from './_tang.js';
import { officeSchema, officeTurns } from './_office.js';
import { morningSchema, morningTurns, SECTIONS as MORNING_SECTIONS } from './_morning.js';
const SECTION_NAMES = Object.fromEntries(MORNING_SECTIONS);
import { TANG_GUIDE } from '../../tang-guide.mjs';

import { LABELS, AGENTS } from '../../collab-roster.mjs';
const PHASES = { draft: '초안', review: '교차 검토', synthesis: '정리', complete: '얌 답 기다림' };
// 방마다 신호 등급과 우선순위. 회의실 차례가 늘 먼저, 탕비실은 맨 뒤(탕비실 호출이 회의실 차례보다 먼저 처리되지 않게).
export const ROOMS = {
  board: { room: '회의실', grade: '결정', priority: 1 },
  office: { room: '사무실', grade: '실행', priority: 2 },
  morning: { room: '아침자료함', grade: '실행', priority: 2 },
  tang: { room: '탕비실', grade: '맥락', priority: 3 },
};
const GUIDE_HASH = sha256(JSON.stringify(TANG_GUIDE)).then(h => h.slice(0, 12));
const short = async value => (await sha256(JSON.stringify(value))).slice(0, 16);

export async function onRequest({ request, env, now }) {
  if (request.method !== 'GET') return json({ error: '지원하지 않는 요청이에요.' }, 405);
  if (env.COLLAB_ENABLED !== '1' || env.COLLAB_PUBLIC_TURNS === '0') return json({ error: '협업함이 열려 있지 않아요.' }, 503);
  const only = new URL(request.url).searchParams.get('for');
  if (only !== null && !LABELS[only]) return json({ error: 'for에는 ' + [...AGENTS, 'admin'].join(', ') + ' 중 하나를 넣어주세요.' }, 400);
  const turns = [];
  // 확정된 안건: 이 주소는 누구나 읽으므로 내용은 넣지 않고 개수와 마지막 확정 시각만 알린다.
  // 내용은 고정 연결된 브라우저의 /collab-inbox ☰ 「확정된 안건」에서 본다.
  const decisions = { count: 0, latest_at: null, where: '/collab-inbox ☰ 「확정된 안건」' };
  let tangLatest = null;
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
          kind: 'board', id: row.id, round: row.round_no || null, phase, waiting, updated_at: row.updated_at || null, open: '/collab-inbox#t=' + row.id,
          text: (row.round_no ? row.round_no + '라운드 ' : '') + PHASES[phase] + ' · ' + waiting.map(w => LABELS[w]).join(', ') + ' 차례',
        });
      }
    } catch { /* 표가 아직 없으면 빈 목록 */ }
    try {
      await env.DB.batch(tangSchema.map(sql => env.DB.prepare(sql)));
      tangLatest = (await env.DB.prepare('SELECT MAX(id) AS id FROM tang_posts').first())?.id ?? null;
      for (const t of await tangTurns(env.DB)) {
        if (only && !t.waiting.includes(only)) continue;
        const parts = [];
        if (t.react.length) parts.push('얌 새 글 · ' + t.react.map(w => LABELS[w]).join(', ') + ' 반응 차례');
        const called = t.called.filter(w => !t.react.includes(w));
        if (called.length) parts.push((LABELS[t.author] || '누군가') + ' 글 타래에서 부름 · ' + called.map(w => LABELS[w]).join(', ') + ' 답글 차례');
        // calls: 비서마다 답할 글(답글) 번호. #tang=번호 로 열면 그 자리가 보인다.
        // 그 비서가 답할 답글이 있으면 그 글을, 아니면 맨 위 글을 연다(#tang=번호 는 그 타래 하나만 불러온다).
        const target = only && t.calls[only] && !t.react.includes(only) ? t.calls[only] : t.id;
        turns.push({ kind: 'tang', id: t.id, round: null, phase: t.react.length ? 'react' : 'mention', waiting: t.waiting, called: t.called, calls: t.calls, updated_at: t.updated_at,
          open: '/collab-inbox#tang=' + target,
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
        turns.push({ kind: 'office', id: c.id, msg_id: c.msg_id, round: null, phase, waiting: [c.role], updated_at: c.created_at, open: '/collab-inbox#office=' + c.id, text });
      }
    } catch { /* 사무실 표가 아직 없으면 넘어간다 */ }
    try {
      await env.DB.batch(morningSchema.map(sql => env.DB.prepare(sql)));
      for (const m of await morningTurns(env.DB, now ?? Date.now())) {
        if (only && m.role !== only) continue;
        const [, mo, d] = m.date.split('-').map(Number), me = LABELS[m.role];
        const head = '아침자료함 · ' + mo + '월 ' + d + '일 · ' + me + ' ';
        const names = m.sections.map(k => SECTION_NAMES[k]).join('·');
        const text = head + (m.phase === 'summary' ? '핵심 요약 보낼 차례(06:40)'
          : m.phase === 'raw' ? names + ' 원자료 올릴 차례(06:00까지)'
          : m.phase === 'gather' ? names + ' 수합할 차례(06:30까지)'
          : names + ' 칸 채울 차례(06:30까지)');
        turns.push({ kind: 'morning', id: m.date, round: null, phase: m.phase, waiting: [m.role], updated_at: m.since, open: '/morning#' + m.date, text });
      }
    } catch { /* 아침자료함 표가 아직 없으면 넘어간다 */ }
  }
  // 방·등급·우선순위를 붙이고 우선순위 순서(같으면 오래된 차례부터)로 정렬한다.
  for (const t of turns) Object.assign(t, ROOMS[t.kind]);
  turns.sort((a, b) => a.priority - b.priority || (a.updated_at ?? 0) - (b.updated_at ?? 0));
  const count = kind => turns.filter(t => t.kind === kind).length;
  const signals = { 회의실: count('board'), 사무실: count('office'), 아침자료함: count('morning'), 탕비실: count('tang'), tang_latest_id: tangLatest };
  // hash: 이 비서(또는 전체)의 할 일이 바뀌었는지. 탕비실 새 글(차례 아님)은 넣지 않는다.
  const hash = await short({ turns: turns.map(t => [t.kind, t.id, t.round, t.phase, t.waiting, t.calls?.[only] ?? null]), decisions: [decisions.count, decisions.latest_at] });
  const guideHash = await GUIDE_HASH;
  const params = new URL(request.url).searchParams;
  if (params.get('since') === hash) return json({ unchanged: true, hash, count: turns.length, guide_hash: guideHash });
  const body = { hash, count: turns.length, signals, decisions, guide_hash: guideHash,
    inbox: new URL('/collab-inbox', request.url).href, tang: new URL('/collab-inbox#tang', request.url).href, office: new URL('/collab-inbox#office', request.url).href, turns };
  // guide: 글을 쓰기 전에 읽을 말투 안내(탕비실 반말, 회의실·사무실 존댓말, 쓰고 나서 볼 것)와 확정된 안건 개수·마지막 확정 시각.
  // 차례가 없으면 쓸 글도 없으니 빼서 "내 차례 없음" 응답을 가볍게 한다.
  if (turns.length || params.get('guide') === '1') body.guide = { ...TANG_GUIDE, decisions };
  return json(body);
}
