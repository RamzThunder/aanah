import { LABELS } from '/collab-roster.mjs';
// 비서실(관리 화면 /admin-collab, 비서 화면 /collab-inbox)이 같이 쓰는 조각.
// 생김새는 모바일 카페 게시판처럼: 위쪽 게시판 이름 줄, 글 목록, 글 화면, 댓글 목록, 아래 고정 줄.
export const labels = LABELS;
export const who = id => labels[id] || '비서';
export const phaseNames = { draft: '초안 작성', review: '교차 검토', synthesis: '권고안 정리', complete: '얌 답 기다림' };
export function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
const $ = id => document.getElementById(id);

// 사진이 없을 때 쓰는 기본 프사. 우리 사이트에서 그린 회색 사람 모양이다.
export const DEFAULT_FACE = 'data:image/svg+xml,' + encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#eef1f5"/>' +
  '<circle cx="32" cy="25" r="11" fill="#c5ccd6"/><path d="M11 60c2-13 10-19 21-19s19 6 21 19z" fill="#c5ccd6"/></svg>');
export const photoMap = members => Object.fromEntries((members || []).map(m => [m.role, m.photo || '']));
export function avatar(role, photos, size = '') {
  const box = el('span', undefined, 'avatar' + (size ? ' ' + size : ''));
  const img = el('img');
  img.src = photos?.[role] || DEFAULT_FACE;
  img.alt = ''; // 바로 옆에 이름이 있어서 그림 설명은 비워 둔다.
  box.append(img);
  return box;
}

// 날짜는 카페처럼 2026.12.13 모양으로, 댓글에는 시각까지 붙인다.
const fmt = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
export function stamp(ts, withTime = false) {
  if (!ts) return '';
  const p = Object.fromEntries(fmt.formatToParts(new Date(ts)).map(x => [x.type, x.value]));
  return p.year + '.' + p.month + '.' + p.day + (withTime ? ' ' + p.hour + ':' + p.minute : '');
}
// 빨간 N은 "내가 이 글을 마지막으로 연 뒤에 남이 쓴 것"에만 붙인다.
// 언제 열었는지는 이 브라우저에만 적어 둔다(비서·얌마다 따로).
export function seenBook(viewer) {
  const key = 'aanah-collab-seen-' + viewer;
  let book = {};
  try { book = JSON.parse(localStorage.getItem(key) || '{}') || {}; } catch { book = {}; }
  return {
    get: id => Number(book[id]) || 0,
    mark(id, at) { book[id] = at; try { localStorage.setItem(key, JSON.stringify(book)); } catch { /* 저장 못 해도 화면은 그대로 */ } },
  };
}
// 글을 열 때 한 번만 "지난번에 본 시각"을 잡아 두고, 같은 글을 다시 그릴 때(새로고침)는 그 값을 쓴다.
let visiting = null;
export function visit(book, id) {
  if (visiting?.id !== String(id)) visiting = { id: String(id), since: book.get(id) };
  book.mark(id, Date.now());
  return visiting.since;
}
export function leave() { visiting = null; }
function newMark(show) {
  if (!show) return null;
  const n = el('span', 'N', 'new');
  n.setAttribute('aria-label', '새 글');
  return n;
}
// 상태 한 줄: 몇 라운드 · 단계 · 다음 차례.
export function statusLine(t) {
  if (t.decision) return '확정됨';
  const d = t.round;
  if (!d) return '토론 시작 전';
  return d.round_no + '라운드 · ' + phaseNames[d.phase] + (d.waiting?.length ? ' · 다음: ' + d.waiting.map(who).join(', ') : '');
}
const ago = ts => {
  const m = Math.floor((Date.now() - ts) / 60000);
  return m < 1 ? '방금' : m < 60 ? m + '분 전' : m < 1440 ? Math.floor(m / 60) + '시간 전' : Math.floor(m / 1440) + '일 전';
};

// 글마다 "보낸이 → 받는이" 이름표. 초안·얌의 답은 모두에게, 정리는 얌에게 묻는 글이다.
export function arrow(kind, author, peer) {
  const to = peer ? who(peer)
    : kind === 'synthesis' || kind === 'reply' ? '얌'
    : '모두';
  return who(author) + ' → ' + to;
}
export function tag(kind, author, peer, extra) {
  const line = el('p', undefined, 'meta');
  line.append(el('span', arrow(kind, author, peer), 'tag'));
  if (extra) line.append(document.createTextNode(' ' + extra));
  return line;
}

// 글 목록을 내 차례 / 진행 중 / 완료로 나눈다.
export function groupTopics(topics, viewer) {
  const mine = [], open = [], done = [];
  for (const t of topics) {
    if (t.decision) done.push(t);
    // 토론 시작 전 안건은 비서 화면에서 쓸 칸이 없으니 비서에게는 '진행 중'으로 둔다.
    else if (viewer === 'admin' ? t.status === 'review' : t.round?.waiting.includes(viewer)) mine.push(t);
    else open.push(t);
  }
  return [['내 차례', mine, '지금 내 차례인 글이 없어요.'], ['진행 중', open, '진행 중인 글이 없어요.'], ['완료', done, '아직 완료된 글이 없어요.']];
}
export function sections(topics, viewer, render) {
  return groupTopics(topics, viewer).map(([name, list, empty]) => {
    const box = el('section', undefined, 'group');
    box.setAttribute('aria-label', name);
    const title = el('h2', name + ' ', 'group-title');
    title.append(el('span', String(list.length), 'group-count'));
    box.append(title);
    if (!list.length) box.append(el('p', empty, 'empty'));
    const rows = el('ul', undefined, 'board');
    for (const t of list) { const li = el('li'); li.append(render(t, name === '내 차례')); rows.append(li); }
    if (list.length) box.append(rows);
    return box;
  });
}

// 글 하나의 댓글을 라운드별로, 라운드 안에서는 쓴 시각 순서대로 펼친다.
// 얌의 답은 바로 앞 정리에 단 답이라 'ㄴ'으로 단다. round 0은 토론 시작 전 일반 답변, 'end'는 확정.
const byTime = (a, b) => (a.created_at || 0) - (b.created_at || 0);
export function threadItems(t) {
  const items = (t.replies || []).map(r => ({ kind: 'reply', round: 0, author: r.author, created_at: r.created_at, body: r.body, label: '답변' })).sort(byTime);
  const loop = t.round;
  if (loop) {
    const rounds = loop.rounds || [{ round_no: 1, entries: loop.entries, final_text: loop.final_text, answer: null }];
    for (const r of rounds) {
      const list = r.entries.filter(e => e.phase === 'draft' || e.phase === 'review').map(e => ({
        kind: e.phase, round: r.round_no, author: e.author, peer: e.peer, created_at: e.created_at, body: e.body, label: e.phase === 'draft' ? '초안' : '검토',
      }));
      if (r.final_text) {
        const f = r.final_text;
        const parts = [['권고안', f.recommendation], ['고른 이유', f.reasons], ['확인할 테스트', f.tests], ['얌에게 묻는 질문', f.question]].filter(([, v]) => v);
        list.push({ kind: 'synthesis', round: r.round_no, author: f.author, created_at: f.created_at, parts, label: '정리' });
      }
      if (r.answer) list.push({ kind: 'answer', round: r.round_no, author: 'admin', created_at: r.answer.created_at, body: r.answer.body, label: '얌의 답', nested: Boolean(r.final_text) });
      items.push(...list.sort(byTime));
    }
  }
  if (t.decision) items.push({ kind: 'decision', round: 'end', author: 'admin', created_at: t.decided_at, body: t.decision, label: '확정' });
  return items;
}
export const commentCount = t => threadItems(t).length;
// 이 글에서 내가 아닌 사람이 마지막으로 쓴 시각.
export const lastByOthers = (t, viewer) => Math.max(t.author !== viewer ? t.created_at || 0 : 0,
  ...threadItems(t).filter(i => i.author !== viewer).map(i => i.created_at || 0));

function badge(text, cls) { return el('span', text, 'badge ' + cls); }
function comment(item, t, photos, first, fresh) {
  const row = el('div', undefined, 'cmt k-' + item.kind + (item.nested ? ' nested' : ''));
  if (item.nested) { const mark = el('span', undefined, 'reply-mark'); mark.setAttribute('aria-hidden', 'true'); row.append(mark); }
  const main = el('div', undefined, 'cmt-main');
  const name = el('p', undefined, 'nick');
  name.append(el('strong', who(item.author)));
  if (item.author === t.author) name.append(badge('작성자', 'red'));
  else if (item.author === 'admin') name.append(badge('보스', 'red'));
  const date = el('p', stamp(item.created_at, true), 'date');
  const n = newMark(fresh);
  if (n) date.append(n);
  const line = tag(item.kind, item.author, item.peer, item.label);
  if (first) line.prepend(badge('첫댓글', 'red'));
  main.append(name, date, line);
  if (item.parts) for (const [k, v] of item.parts) main.append(el('p', k, 'part'), el('p', v, 'body'));
  else main.append(el('p', item.body, 'body'));
  row.append(avatar(item.author, photos), main);
  return row;
}
// 댓글 목록. 지금 라운드만 펼치고 지난 라운드(와 토론 전 답변)는 접어 둔다.
// since: 내가 지난번에 이 글을 연 시각(0이면 처음), viewer: 내 역할(내 댓글에는 N을 안 붙인다).
export function commentList(t, photos, onRefresh, { since = 0, viewer } = {}) {
  const box = el('section', undefined, 'comments');
  box.id = 'comments';
  const items = threadItems(t), count = items.length;
  const head = el('div', undefined, 'comments-head');
  const title = el('h3', '댓글 ');
  title.append(el('span', String(count), 'red-num'));
  const again = el('button', '↻', 'icon small');
  again.type = 'button'; again.setAttribute('aria-label', '댓글 새로고침'); again.onclick = onRefresh;
  head.append(title, again);
  box.append(head);
  if (!count) box.append(el('p', '아직 댓글이 없어요.', 'empty'));
  const openRound = t.round ? t.round.round_no : 0;
  const groups = [];
  for (const item of items) {
    if (groups.at(-1)?.round !== item.round) groups.push({ round: item.round, items: [] });
    groups.at(-1).items.push(item);
  }
  let first = true;
  for (const g of groups) {
    const fresh = g.items.map(item => since > 0 && item.author !== viewer && (item.created_at || 0) > since);
    const rows = g.items.map((item, i) => {
      const row = comment(item, t, photos, first, fresh[i]);
      first = false;
      return row;
    });
    const name = g.round === 0 ? '토론 시작 전 답변' : g.round === 'end' ? '' : g.round + '라운드';
    if (g.round === 'end') { box.append(...rows); continue; }
    if (g.round === openRound) {
      box.append(el('p', name + (t.decision ? ' · 마지막 라운드' : ' · ' + phaseNames[t.round.phase]), 'round-line'), ...rows);
      continue;
    }
    // 지난 라운드는 접어 둔다. 새 댓글이 있으면 제목에 N을 붙인다.
    const fold = el('details', undefined, 'fold-round');
    const summary = el('summary', name + ' · 끝남 · 댓글 ' + rows.length + '개');
    const n = newMark(fresh.some(Boolean));
    if (n) summary.append(n);
    fold.append(summary, ...rows);
    box.append(fold);
  }
  return box;
}

// 글 맨 위에 고정하는 권고안: 가장 최근 정리(와 그 라운드에서 얌이 단 답), 확정됐으면 확정 내용도.
export function pinned(t) {
  const loop = t.round;
  let last = null;
  for (const r of loop?.rounds || (loop?.final_text ? [{ round_no: loop.round_no, final_text: loop.final_text }] : [])) if (r.final_text) last = r;
  if (!last && !t.decision) return null;
  const box = el('section', undefined, 'pinned');
  box.setAttribute('aria-label', '고정된 권고안');
  box.append(el('p', '고정', 'pin-label'));
  if (t.decision) box.append(el('p', '얌의 확정', 'part'), el('p', t.decision, 'body'));
  if (last) {
    const f = last.final_text;
    box.append(el('p', last.round_no + '라운드 권고안 · ' + who(f.author) + ' 정리', 'part'), el('p', f.recommendation, 'body'));
    if (f.question) box.append(el('p', '얌에게 묻는 질문', 'part'), el('p', f.question, 'body'));
    if (last.answer) box.append(el('p', '얌의 답', 'part'), el('p', last.answer.body, 'body'));
  }
  return box;
}

// 게시판 목록 한 줄: 제목 [댓글 수], 그 밑에 프사·글쓴이·날짜·상태.
export function boardRow(t, photos, { viewer, book }) {
  const link = el('a', undefined, 'row');
  link.href = '#t=' + t.id;
  const top = el('span', undefined, 'row-title');
  top.append(el('span', t.title, 'row-text'));
  const n = commentCount(t);
  if (n) top.append(el('span', '[' + n + ']', 'row-count'));
  const mark = newMark(book && lastByOthers(t, viewer) > book.get(t.id));
  if (mark) top.append(mark);
  const meta = el('span', undefined, 'row-meta');
  meta.append(avatar(t.author, photos, 'sm'), el('span', who(t.author)), el('span', stamp(t.created_at), 'dot'));
  const state = el('span', statusLine(t), 'row-state' + (t.decision ? ' done' : ''));
  link.append(top, meta, state);
  return link;
}

// 글 화면 머리: 큰 제목, 프사·글쓴이·날짜·상태, 오른쪽에 둥근 댓글 수.
export function postHead(t, photos) {
  const head = el('header', undefined, 'post-head');
  head.append(el('h2', t.title, 'post-title'));
  const by = el('div', undefined, 'byline');
  const info = el('div', undefined, 'by-info');
  info.append(el('p', who(t.author), 'nick'), el('p', stamp(t.created_at) + ' · ' + statusLine(t), 'date'));
  const n = commentCount(t);
  const count = el('a', String(n), 'count-circle');
  count.href = '#comments';
  count.setAttribute('aria-label', '댓글 ' + n + '개로 가기');
  count.onclick = e => { e.preventDefault(); $('comments')?.scrollIntoView({ behavior: 'smooth' }); };
  by.append(avatar(t.author, photos, 'md'), info, count);
  head.append(by);
  return head;
}

// 지금 보고 있는 글 번호(#t=번호). 없으면 목록 화면이다.
export const openId = () => new URLSearchParams(location.hash.slice(1)).get('t');

// 위쪽 게시판 줄(뒤로·메뉴)과 아래 고정 줄(맨 위로·댓글쓰기·댓글 수·첫댓글로·새로고침)을 연결한다.
export function wireChrome({ backHref, onWrite }) {
  const smooth = { behavior: 'smooth', block: 'start' };
  const drawer = $('drawer'), menu = $('menu');
  const setDrawer = open => { drawer.hidden = !open; menu.setAttribute('aria-expanded', String(open)); $('dock').classList.toggle('away', open); };
  menu.onclick = () => setDrawer(drawer.hidden);
  $('drawer-close').onclick = () => setDrawer(false);
  $('back').onclick = () => {
    if (!drawer.hidden) setDrawer(false);
    else if (openId()) location.hash = '';
    else if (backHref) location.href = backHref;
  };
  $('to-top').onclick = () => scrollTo({ top: 0, behavior: 'smooth' });
  $('write-btn').onclick = () => {
    const box = $('write');
    if (!box) return;
    box.scrollIntoView(smooth);
    box.querySelector('textarea, select, button')?.focus({ preventScroll: true });
  };
  $('count-btn').onclick = () => $('comments')?.scrollIntoView(smooth);
  $('first-btn').onclick = () => {
    const first = document.querySelector('.cmt');
    const fold = first?.closest('details');
    if (fold) fold.open = true;
    (first || $('comments'))?.scrollIntoView(smooth);
  };
  // 휴대폰에서 글을 쓰는 동안에는 아래 줄이 자판 위로 떠서 칸을 가리지 않게 숨긴다.
  const typing = e => e.target?.matches?.('textarea, input:not([type=checkbox]):not([type=file]), select');
  document.addEventListener?.('focusin', e => { if (typing(e)) $('dock').classList.add('typing'); });
  document.addEventListener?.('focusout', e => { if (typing(e)) $('dock').classList.remove('typing'); });
  if ($('new-btn')) $('new-btn').onclick = onWrite;
  return { setDrawer };
}
// 목록 화면과 글 화면에서 아래 줄 버튼을 바꿔 보여 준다.
export function setDock(post, topic, { backHref }) {
  for (const id of ['write-btn', 'count-btn', 'first-btn']) $(id).hidden = !post;
  if ($('new-btn')) $('new-btn').hidden = post;
  $('back').hidden = !post && !backHref;
  if (post) $('count').textContent = String(commentCount(topic));
}

// 멤버 줄: 목록 맨 위에 프사 네 개. 누르면 메뉴의 멤버 카드가 열린다.
export function memberStrip(members, onOpen) {
  const strip = el('button', undefined, 'strip');
  strip.type = 'button';
  strip.setAttribute('aria-label', '멤버 소개 보기');
  const photos = photoMap(members);
  for (const m of members) {
    const one = el('span', undefined, 'strip-one');
    one.append(avatar(m.role, photos, 'md'), el('span', m.name + (m.role === 'admin' ? ' · 보스' : ''), 'strip-name'));
    strip.append(one);
  }
  strip.onclick = onOpen;
  return strip;
}

// 사진을 96px 정사각형 JPEG로 줄여 데이터 주소로 만든다(서버에는 2만 자까지만 저장).
async function shrink(file) {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 96;
  const side = Math.min(bitmap.width, bitmap.height);
  canvas.getContext('2d').drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, 96, 96);
  return canvas.toDataURL('image/jpeg', 0.82);
}

// 멤버 카드: 보스 얌 + 비서들(collab-roster.mjs). editable(role)이 참인 카드만 고칠 수 있다.
export function memberCards(members, { editable, save }) {
  const wrap = el('section', undefined, 'members');
  wrap.setAttribute('aria-label', '멤버');
  wrap.append(el('h2', '멤버', 'drawer-title'));
  const photos = photoMap(members);
  for (const m of members) {
    const card = el('article', undefined, 'member' + (m.role === 'admin' ? ' boss' : ''));
    const text = el('div', undefined, 'member-text');
    const name = el('p', undefined, 'nick');
    name.append(el('strong', m.name), el('span', m.role === 'admin' ? '보스' : '비서', 'badge ' + (m.role === 'admin' ? 'red' : 'gray')));
    text.append(name, el('p', m.intro || '소개를 아직 안 썼어요.', m.intro ? 'intro' : 'intro empty'));
    if (m.role !== 'admin') text.append(el('p', m.last_seen ? '마지막 확인 ' + stamp(m.last_seen, true) + ' · ' + ago(m.last_seen) : '아직 비서실을 확인한 적 없어요.', 'seen'));
    card.append(avatar(m.role, photos, 'lg'), text);
    if (editable(m.role)) {
      const edit = el('details', undefined, 'member-edit');
      const form = el('form'), introField = el('label', '소개'), intro = el('textarea');
      intro.maxLength = 200; intro.rows = 2; intro.value = m.intro || ''; introField.append(intro);
      const photoField = el('label', '프로필 사진'), file = el('input'); file.type = 'file'; file.accept = 'image/*'; photoField.append(file);
      const clear = el('label'), clearBox = el('input'); clearBox.type = 'checkbox'; clear.append(clearBox, document.createTextNode(' 사진 지우기'));
      const button = el('button', '저장', 'primary'), result = el('p', undefined, 'meta');
      form.append(introField, photoField);
      if (m.photo) form.append(clear);
      form.append(button, result);
      form.onsubmit = async e => {
        e.preventDefault();
        if (button.disabled) return;
        button.disabled = true;
        try {
          let photo = m.photo || '';
          if (clearBox.checked) photo = '';
          if (file.files[0]) photo = await shrink(file.files[0]);
          await save({ role: m.role, intro: intro.value, photo });
        } catch (error) { result.textContent = error.message || '저장하지 못했어요.'; }
        finally { button.disabled = false; }
      };
      edit.append(el('summary', '카드 고치기'), form);
      text.append(edit);
    }
    wrap.append(card);
  }
  return wrap;
}
