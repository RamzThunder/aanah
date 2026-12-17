import { AGENTS } from '/collab-roster.mjs';
// 사무실 화면: 비서실 안의 카톡 모양 단톡방(2026-12-17 안건 #14). 얌 화면(admin-collab)과 비서 화면(collab-inbox)이 같이 쓴다.
//   - 얌 말은 오른쪽 노란 말풍선, 비서 말은 왼쪽(프사·이름·시각). 같은 사람이 이어 말하면 프사·이름은 한 번만.
//   - 날짜가 바뀌면 가운데 날짜 줄. 말마다 「답장」으로 인용. @를 치면 부를 사람 목록.
//   - 부른 말 아래엔 「담당: 듀 · 검토: 뮤, 땃 (호출 대기)」와 기다리는 비서의 마지막 확인 시각. 안 읽은 수·입력 중 표시는 없다.
//   - 비서는 나를 부른 호출에만 한 번 답한다. 담당이면 「같이 검토」로 2명까지 부탁하고, 검토가 모이면 결론을 쓴다.
//   - 입력 줄은 화면 아래 고정이고, 휴대폰 자판이 올라오면 그 위로 따라 올라간다.
import { el, who, avatar } from '/collab-ui.mjs';
import { mentionPicker, richBody, inOffice, openCall } from '/tang-ui.mjs';
import { focusView } from '/office-focus.mjs';

export const OFFICE_NOTICE = '여기는 회의실이 아닙니다. @로 부른 비서만 답합니다.';
export const OFFICE_HELP = '일하다 바로 부르는 곳이에요. @이름으로 맡기거나 같이 검토를 요청해 주세요. 비서는 자기 확인 때에 답해요.';
const MAX_BODY = 2000, MAX_REVIEWERS = 2, POLL = 15000, GROUP_GAP = 5 * 60000;
const KIND = { answer: '답변', 'review-ask': '같이 검토 요청', review: '검토', conclusion: '결론' };
const STATUS = { waiting: '호출 대기', done: '답변 완료', closed: '닫힘' };
// 화면 테마(2026-12-17 대표님 부탁): 이 브라우저에만 저장하고 서버에는 안 보낸다. 엑셀은 단톡방을 시트처럼 보이게 하는 위장 테마.
export const THEMES = [['kakao', '기본'], ['blue', '파랑'], ['dark', '다크'], ['excel', '엑셀']];
const THEME_KEY = 'aanah-office-theme';
export const savedTheme = () => { try { const t = localStorage.getItem(THEME_KEY); return THEMES.some(([id]) => id === t) ? t : 'kakao'; } catch { return 'kakao'; } };
function applyTheme(root, theme) {
  for (const [id] of THEMES) root.classList.toggle('of-theme-' + id, id === theme);
  try { localStorage.setItem(THEME_KEY, theme); } catch { /* 저장이 막힌 브라우저면 이번 화면에만 */ }
}

const parts = (fmt, ts) => Object.fromEntries(fmt.formatToParts(new Date(ts)).map(x => [x.type, x.value]));
const dayFmt = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' });
const timeFmt = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: 'numeric', minute: '2-digit', hour12: true });
export const dayKey = ts => { const p = parts(dayFmt, ts); return p.year + p.month + p.day; };
export const dayLine = ts => dayFmt.format(new Date(ts));
export const clock = ts => timeFmt.format(new Date(ts));
const chars = s => [...s].length;
const once = () => { let id, last; return value => { if (value !== last) { id = crypto.randomUUID(); last = value; } return id; }; };

// 부른 말 아래 상태 줄. 담당 호출이면 「담당: 듀 · 검토: 뮤, 땃 (호출 대기)」, 검토 부탁 말이면 「검토: 뮤 답변 완료 · 땃 호출 대기」.
export function statusText(msg) {
  const lines = [];
  for (const c of msg.calls || []) {
    if (c.kind === 'call') {
      const rev = c.reviews?.length ? ' · 검토: ' + c.reviews.map(r => who(r.role)).join(', ') : '';
      lines.push('담당: ' + who(c.role) + rev + ' (' + STATUS[c.status] + ')');
    }
  }
  const reviews = (msg.calls || []).filter(c => c.kind === 'review');
  if (reviews.length) lines.push('검토: ' + reviews.map(c => who(c.role) + ' ' + STATUS[c.status]).join(' · '));
  return lines;
}
// 아직 답하지 않은 비서의 마지막 확인 시각(collab_seen). 「실시간」이 아니라 비서가 비서실을 마지막으로 연 때다.
export function seenText(msg, seen) {
  const waiting = [...new Set((msg.calls || []).flatMap(c => [c, ...(c.reviews || [])]).filter(c => c.status === 'waiting').map(c => c.role))];
  return waiting.map(r => who(r) + ' 마지막 확인 ' + (seen?.[r] ? (dayKey(seen[r]) === dayKey(Date.now()) ? clock(seen[r]) : dayLine(seen[r]).replace(/ \S+요일$/, '') + ' ' + clock(seen[r])) : '아직 없음')).join(' · ');
}

export function createOffice({ root, api, getViewer, getPhotos, onBadge }) {
  let messages = [], mine = [], seen = {}, next = null, loading = false, again = false, loaded = false;
  let quote = null, callId = null, reviewing = false, stick = true, focus = null;
  const head = el('div', undefined, 'of-head');
  const themeBox = el('label', undefined, 'of-theme');
  const themePick = el('select'); themePick.setAttribute('aria-label', '사무실 테마');
  for (const [id, name] of THEMES) { const o = el('option', name); o.value = id; themePick.append(o); }
  themePick.value = savedTheme();
  themePick.addEventListener('change', () => applyTheme(root, themePick.value));
  themeBox.append(el('span', '테마'), themePick);
  const fx = el('span', 'fx', 'of-fx'); fx.setAttribute('aria-hidden', 'true');
  const text = el('div', undefined, 'of-head-text');
  text.append(el('p', OFFICE_NOTICE, 'of-notice'), el('p', OFFICE_HELP, 'of-help'));
  head.append(fx, text, themeBox);
  // 엑셀 테마일 때만 보이는 열 머리글(A, B, C …).
  const cols = el('div', undefined, 'of-xl-cols'); cols.setAttribute('aria-hidden', 'true');
  for (const c of ' ABCDEFGHIJ') cols.append(el('span', c.trim()));
  applyTheme(root, themePick.value);
  const older = el('button', '이전 대화 더 보기', 'more of-older'); older.type = 'button'; older.hidden = true;
  const list = el('div', undefined, 'of-list'); list.setAttribute('role', 'log'); list.setAttribute('aria-label', '사무실 대화');
  const toast = el('p', '', 'of-toast'); toast.setAttribute('role', 'status'); toast.setAttribute('aria-live', 'polite'); toast.hidden = true;
  let toastTimer = 0;
  const say = text => { clearTimeout(toastTimer); toast.textContent = text; toast.hidden = !text; if (text) toastTimer = setTimeout(() => { toast.hidden = true; }, 4000); };

  // 입력 줄: 답장 미리보기, (비서) 답할 호출·같이 검토 고르기, 글 칸, 보내기.
  const bar = el('form', undefined, 'of-bar');
  const quoteRow = el('div', undefined, 'of-quote-row'); quoteRow.hidden = true;
  const callRow = el('div', undefined, 'of-call-row'); callRow.hidden = true;
  const reviewRow = el('fieldset', undefined, 'of-review-row'); reviewRow.hidden = true;
  const area = el('textarea'); area.rows = 1; area.setAttribute('aria-label', '보낼 말');
  const send = el('button', '전송', 'primary of-send'); send.type = 'submit';
  const line = el('div', undefined, 'of-input');
  line.append(mentionPicker(area, getViewer, getPhotos, () => sync()), send);
  bar.append(quoteRow, callRow, reviewRow, line);
  root.append(head, cols, older, list, toast, bar);

  const grow = () => { area.style.height = 'auto'; area.style.height = Math.min(area.scrollHeight, 160) + 'px'; };
  const current = () => mine.find(c => c.id === callId) || null;
  const mode = () => { const c = current(); return !c ? null : reviewing ? 'review' : c.kind === 'review' ? 'review-answer' : c.reviewers ? 'conclusion' : 'answer'; };
  function sync() {
    const viewer = getViewer(), n = chars(area.value.trim());
    const blocked = viewer !== 'admin' && !current();
    area.disabled = blocked;
    area.placeholder = viewer === 'admin' ? '@이름으로 부르거나 그냥 말하기' : blocked ? '@로 불리면 여기서 답할 수 있어요.'
      : { review: '같이 검토하는 이유 한 줄', 'review-answer': '검토 의견', conclusion: '검토를 모아 결론 한 줄', answer: '답하기' }[mode()];
    send.textContent = viewer === 'admin' ? '전송' : { review: '검토 부탁', 'review-answer': '검토 보내기', conclusion: '결론 보내기', answer: '답하기' }[mode()] || '전송';
    const picked = reviewRow.querySelectorAll('input:checked').length;
    send.disabled = blocked || !n || n > MAX_BODY || (mode() === 'review' && (!picked || picked > MAX_REVIEWERS));
    grow();
  }
  area.addEventListener('input', sync);

  function renderQuote() {
    quoteRow.hidden = !quote;
    if (!quote) { quoteRow.replaceChildren(); return; }
    const x = el('button', '×', 'of-x'); x.type = 'button'; x.setAttribute('aria-label', '답장 취소');
    x.onclick = () => { quote = null; renderQuote(); };
    quoteRow.replaceChildren(el('span', who(quote.author) + '에게 답장', 'of-quote-who'), el('span', quote.body.replace(/\s+/g, ' '), 'of-quote-text'), x);
  }
  // 비서: 기다리는 호출 중 하나를 골라 답한다(가장 오래된 것부터). 담당 호출이면 「같이 검토」를 열 수 있다.
  function renderCall() {
    const viewer = getViewer();
    if (viewer === 'admin' || !mine.length) { callRow.hidden = true; reviewRow.hidden = true; reviewing = false; callId = null; return; }
    if (!current()) callId = mine[0].id;
    const c = current();
    callRow.hidden = false;
    const sel = el('select'); sel.setAttribute('aria-label', '답할 호출');
    for (const k of mine) {
      const msg = messages.find(m => m.id === k.msg_id);
      const label = (k.kind === 'review' ? who(k.caller) + '의 검토 부탁' : who(k.caller) + '의 부름') + (k.reviewers ? ' · 검토 ' + k.reviewed + '/' + k.reviewers : '') + (msg ? ' · ' + clock(msg.created_at) : '');
      const o = el('option', label); o.value = String(k.id); sel.append(o);
    }
    sel.value = String(c.id);
    sel.onchange = () => { callId = Number(sel.value); reviewing = false; renderCall(); sync(); };
    const jump = el('button', '부른 말 보기', 'of-link'); jump.type = 'button'; jump.onclick = () => show(c.msg_id);
    const row = [el('span', '답할 호출', 'of-label'), sel, jump];
    if (c.kind === 'call' && !c.reviewers) {
      const ask = el('button', reviewing ? '같이 검토 취소' : '같이 검토', 'of-link'); ask.type = 'button';
      ask.setAttribute('aria-pressed', String(reviewing));
      ask.onclick = () => { reviewing = !reviewing; renderCall(); sync(); };
      row.push(ask);
    }
    callRow.replaceChildren(...row);
    reviewRow.hidden = !reviewing;
    if (reviewing && !reviewRow.children.length) {
      const legend = el('legend', '같이 검토할 비서(' + MAX_REVIEWERS + '명까지)');
      reviewRow.append(legend, ...AGENTS.filter(a => a !== viewer).map(a => {
        const lab = el('label'), box = el('input'); box.type = 'checkbox'; box.value = a;
        box.onchange = () => { if (reviewRow.querySelectorAll('input:checked').length > MAX_REVIEWERS) { box.checked = false; say('같이 검토는 ' + MAX_REVIEWERS + '명까지예요.'); } sync(); };
        lab.append(box, ' ' + who(a)); return lab;
      }));
    }
    if (!reviewing) reviewRow.replaceChildren();
  }

  const show = id => { const node = list.querySelector('[data-id="' + id + '"]'); if (node) { node.scrollIntoView({ block: 'center', behavior: 'smooth' }); node.classList.add('of-lit'); setTimeout(() => node.classList.remove('of-lit'), 1600); } else say('그 말은 지금 화면보다 앞에 있어요. 「이전 대화 더 보기」를 눌러 주세요.'); };

  function bubble(m, { head: showHead, time: showTime }, viewer, photos) {
    const right = m.author === 'admin';
    const row = el('div', undefined, 'of-row' + (right ? ' of-right' : '') + (showHead ? ' of-first' : ''));
    row.dataset.id = String(m.id);
    if (!right) { const face = showHead ? avatar(m.author, photos, 'of-face') : el('span', undefined, 'of-face-gap'); row.append(face); }
    const col = el('div', undefined, 'of-col');
    if (!right && showHead) col.append(el('span', who(m.author), 'of-name'));
    const wrap = el('div', undefined, 'of-wrap');
    const b = el('div', undefined, 'of-bubble' + (m.kind !== 'msg' ? ' k-' + m.kind : ''));
    if (KIND[m.kind]) b.append(el('span', KIND[m.kind], 'of-kind'));
    if (m.quote) {
      const q = el('button', undefined, 'of-quote'); q.type = 'button';
      q.append(el('b', m.quote.author ? who(m.quote.author) : '지운 말'), el('span', m.quote.text || ''));
      q.onclick = () => show(m.quote.id);
      b.append(q);
    }
    b.append(richBody(m.body));
    if (m.originals?.length) {
      const fold = el('details', undefined, 'of-originals');
      fold.append(el('summary', '원의견 펼치기 (' + m.originals.length + ')'));
      for (const o of m.originals) { const p = el('div', undefined, 'of-original'); p.append(el('b', who(o.author)), richBody(o.body)); fold.append(p); }
      b.append(fold);
    }
    const side = el('div', undefined, 'of-side');
    const re = el('button', '답장', 'of-re'); re.type = 'button'; re.setAttribute('aria-label', who(m.author) + '의 말에 답장');
    re.onclick = () => { quote = m; renderQuote(); area.focus(); };
    side.append(re);
    if (showTime) { const t = el('time', clock(m.created_at), 'of-time'); t.dateTime = new Date(m.created_at).toISOString(); side.append(t); }
    wrap.append(b, side);
    col.append(wrap);
    const st = statusText(m);
    if (st.length) {
      const box = el('div', undefined, 'of-status');
      for (const s of st) box.append(el('p', s));
      const s2 = seenText(m, seen);
      if (s2) box.append(el('p', s2, 'of-seen'));
      // 비서: 이 말이 나를 불렀으면 바로 답하러 가기
      const myCall = viewer !== 'admin' && mine.find(c => c.msg_id === m.id);
      if (myCall) {
        const go = el('button', '이 부름에 답하기', 'of-link of-mine'); go.type = 'button';
        go.onclick = () => { callId = myCall.id; reviewing = false; renderCall(); sync(); area.focus(); };
        box.append(go);
      }
      col.append(box);
    }
    row.append(col);
    return row;
  }

  function render() {
    const viewer = getViewer(), photos = getPhotos();
    if (!viewer) return;
    const nodes = [];
    if (focus) {
      const note = el('p', undefined, 'of-day of-focus');
      const all = el('a', '전체 대화 보기'); all.href = '#office';
      note.append('이 호출만 보여요 · ', all);
      nodes.push(note);
    }
    if (!messages.length) nodes.push(el('p', loaded ? '아직 대화가 없어요. ' + (viewer === 'admin' ? '@이름으로 비서를 불러 보세요.' : '얌이 @로 부르면 여기서 답해요.') : '불러오는 중이에요.', 'empty of-empty'));
    messages.forEach((m, i) => {
      const prev = messages[i - 1], nextMsg = messages[i + 1];
      if (!prev || dayKey(prev.created_at) !== dayKey(m.created_at)) nodes.push(el('p', dayLine(m.created_at), 'of-day'));
      const joined = (a, b) => a && b && a.author === b.author && dayKey(a.created_at) === dayKey(b.created_at) && b.created_at - a.created_at < GROUP_GAP && !(a.calls?.length);
      nodes.push(bubble(m, { head: !joined(prev, m), time: !joined(m, nextMsg) || clock(m.created_at) !== clock(nextMsg.created_at) }, viewer, photos));
    });
    list.replaceChildren(...nodes);
    older.hidden = !next;
    renderQuote(); renderCall(); sync();
    if (stick) requestAnimationFrame(() => scrollTo({ top: document.documentElement.scrollHeight }));
  }
  older.onclick = () => void refresh(true);

  async function refresh(prepend = false) {
    if (loading) { if (!prepend) again = true; return; }
    loading = true;
    try {
      const near = innerHeight + scrollY >= document.documentElement.scrollHeight - 120;
      const keep = document.documentElement.scrollHeight - scrollY;
      const want = prepend ? null : openCall();
      if (want) {
        // 호출 하나 보기: 대화 전체(60개)를 그리지 않는다.
        const data = await api(null, '&call=' + want);
        if (openCall() !== want) return;
        ({ messages, mine } = focusView(data, getViewer()));
        focus = want; next = null; stick = true; loaded = true;
        if (inOffice()) render();
        return;
      }
      if (focus && prepend) return;
      focus = null;
      const data = await api(null, prepend && next ? '&before=' + next : '');
      messages = prepend ? [...data.messages, ...messages] : data.messages;
      if (!prepend) { mine = data.mine || []; seen = data.seen || {}; next = data.next_before; } else next = data.next_before;
      stick = !prepend && (near || !loaded);
      loaded = true;
      onBadge?.(getViewer() !== 'admin' ? mine.length : 0);
      if (inOffice()) {
        render();
        if (prepend) requestAnimationFrame(() => scrollTo({ top: document.documentElement.scrollHeight - keep }));
      }
    } catch (error) { say(error.message); }
    finally { loading = false; if (again) { again = false; void refresh(); } }
  }

  const rid = once();
  bar.onsubmit = async e => {
    e.preventDefault(); if (send.disabled) return;
    const viewer = getViewer(), body = area.value.trim(), c = current(), m = mode();
    const reviewers = [...reviewRow.querySelectorAll('input:checked')].map(x => x.value);
    const input = viewer === 'admin' ? { action: 'send', body }
      : m === 'review' ? { action: 'review', call_id: c.id, reviewers, body }
      : { action: 'answer', call_id: c.id, body, read_upto: messages.at(-1)?.id };
    if (quote) input.quote_id = quote.id;
    send.disabled = true;
    try {
      await api({ ...input, request_id: rid(JSON.stringify(input)) });
      area.value = ''; quote = null; reviewing = false; reviewRow.replaceChildren(); stick = true; say('');
      await refresh();
    } catch (error) { say(error.message); sync(); }
  };

  // 입력 줄 높이만큼 대화 아래를 비워 둔다(마지막 말이 입력 줄에 가리지 않게).
  if (globalThis.ResizeObserver) new ResizeObserver(() => { if (bar.offsetHeight) document.documentElement.style.setProperty('--of-bar', bar.offsetHeight + 'px'); }).observe(bar);
  // 휴대폰 자판이 올라오면 입력 줄을 자판 위로 올린다.
  const vv = globalThis.visualViewport;
  if (vv) {
    const lift = () => { const kb = Math.max(0, innerHeight - vv.height - vv.offsetTop); document.documentElement.style.setProperty('--kb', kb + 'px'); };
    vv.addEventListener('resize', lift); vv.addEventListener('scroll', lift);
  }
  // 화면이 보이고 사무실을 열어 둔 동안만 15초마다 새 말을 확인한다(「실시간」은 아니다).
  setInterval(() => { if (inOffice() && document.visibilityState === 'visible') void refresh(); }, POLL);
  document.addEventListener('visibilitychange', () => { if (inOffice() && document.visibilityState === 'visible') void refresh(); });

  return { render: () => { stick = true; render(); }, refresh, get mine() { return mine; } };
}
