// 사무실 호출 하나 보기(#office=호출번호, #office=g대화번호. 2026-12-17 회의실 안건 「비서실 확인 토큰 절약법」 얌 확정).
// 화면 코드(office-ui.mjs)와 테스트가 같이 쓰도록 다른 파일을 불러오지 않는 작은 모듈로 둔다.
// 부른 말, 인용한 말, 그 앞 5개, 그 호출에서 오간 말 전부, 대화 밖의 그 뒤 5개, (결론 차례면) 검토 답만 보여 준다.
export const FOCUS_BEFORE = 5, FOCUS_AFTER = 5;
const cut = s => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return [...t].length > 80 ? [...t].slice(0, 79).join('') + '…' : t; };
// 주소 꼬리 → 서버에 물을 것. '12' → &call=12, 'g34' → &group=34
export const focusQuery = token => /^g\d+$/.test(token) ? '&group=' + token.slice(1) : '&call=' + token;
// 호출 맥락(loadCallContext 응답)을 화면에 그릴 말 목록과 내 할 일 목록으로 바꾼다.
export function focusView(data, viewer) {
  const msg = data.message, thread = data.thread || [];
  const inThread = new Set(thread.map(m => m.id));
  const after = (data.unread || []).filter(m => msg && m.id > msg.id && !inThread.has(m.id)).slice(0, FOCUS_AFTER);
  const picked = [...(data.before || []).slice(-FOCUS_BEFORE), data.quoted, msg, ...thread, ...(data.review_answers || []), ...after].filter(Boolean);
  const byId = new Map();
  for (const m of picked) if (!byId.has(m.id)) byId.set(m.id, { ...m });
  const messages = [...byId.values()].sort((a, b) => a.id - b.id);
  const group = data.group || null;
  for (const m of messages) {
    const q = m.quote_id && byId.get(m.quote_id);
    if (m.quote_id) m.quote = q ? { id: q.id, author: q.author, text: cut(q.body) } : { id: m.quote_id, author: null, text: '' };
    if (group && (inThread.has(m.id) || m.id === group.id)) m.group_id = group.id;
  }
  const call = data.call, reviews = data.reviews || [];
  const here = msg && byId.get(msg.id);
  if (here) {
    const rows = group?.rows || (call ? [call] : []);
    here.calls = rows.map(r => ({ ...r, reviews: r.id === call?.id ? reviews : [] }));
    if (group) here.group = group;
  }
  // 서버가 준 내 할 일(me)이 있으면 그걸, 없으면(예전 서버) 내 호출이 열려 있을 때만.
  const me = data.me !== undefined ? data.me
    : call && call.role === viewer && call.status === 'waiting' ? { ...call, group: call.msg_id, reviewers: reviews.length, reviewed: reviews.filter(r => r.status === 'done').length } : null;
  return { messages, mine: me ? [me] : [] };
}
