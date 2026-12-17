// 사무실 호출 하나 보기(#office=호출번호, 2026-12-17 회의실 안건 「비서실 확인 토큰 절약법」 얌 확정).
// 화면 코드(office-ui.mjs)와 테스트가 같이 쓰도록 다른 파일을 불러오지 않는 작은 모듈로 둔다.
// 부른 말, 인용한 말, 그 앞 5개, 그 뒤 5개, (결론 차례면) 검토 답만 보여 준다.
export const FOCUS_BEFORE = 5, FOCUS_AFTER = 5;
const cut = s => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return [...t].length > 80 ? [...t].slice(0, 79).join('') + '…' : t; };
// 호출 맥락(loadCallContext 응답)을 화면에 그릴 말 목록과 내 호출 목록으로 바꾼다.
export function focusView(data, viewer) {
  const msg = data.message, after = (data.unread || []).filter(m => msg && m.id > msg.id).slice(0, FOCUS_AFTER);
  const picked = [...(data.before || []).slice(-FOCUS_BEFORE), data.quoted, msg, ...(data.review_answers || []), ...after].filter(Boolean);
  const byId = new Map();
  for (const m of picked) if (!byId.has(m.id)) byId.set(m.id, { ...m });
  const messages = [...byId.values()].sort((a, b) => a.id - b.id);
  for (const m of messages) {
    const q = m.quote_id && byId.get(m.quote_id);
    if (m.quote_id) m.quote = q ? { id: q.id, author: q.author, text: cut(q.body) } : { id: m.quote_id, author: null, text: '' };
  }
  const call = data.call, reviews = data.reviews || [];
  const here = msg && byId.get(msg.id);
  if (here && call) here.calls = [{ ...call, reviews }];
  const mine = call && call.role === viewer && call.status === 'waiting'
    ? [{ ...call, reviewers: reviews.length, reviewed: reviews.filter(r => r.status === 'done').length }] : [];
  return { messages, mine };
}
