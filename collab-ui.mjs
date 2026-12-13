// 비서실(관리 화면 /admin-collab, 비서 화면 /collab-inbox)이 같이 쓰는 조각.
// 생김새는 모바일 카페 게시판처럼: 위쪽 게시판 이름 줄, 글 목록, 글 화면, 댓글 목록, 아래 고정 줄.
export const labels = { admin: '얌', du: '듀', mu: '뮤', ttat: '땃' };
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
// 하루 안에 올라온 글에는 빨간 N을 붙인다.
const isNew = ts => ts && Date.now() - ts < 86400000;
function newMark(ts) {
  if (!isNew(ts)) return null;
  const n = el('span', 'N', 'new');
  n.setAttribute('aria-label', '새 글');
  return n;
}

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

// 글 하나의 댓글을 차례대로 펼친다. 검토는 검토한 초안 밑에, 얌의 답은 정리 밑에 'ㄴ'으로 단다.
export function threadItems(t) {
  const items = [];
  for (const r of t.replies || []) items.push({ kind: 'reply', author: r.author, created_at: r.created_at, body: r.body, label: '답변' });
  const loop = t.round;
  if (loop) {
    const rounds = loop.rounds || [{ round_no: 1, entries: loop.entries, final_text: loop.final_text, answer: null }];
    for (const r of rounds) {
      const current = r.round_no === loop.round_no && !t.decision;
      items.push({ divider: r.round_no + '라운드' + (current ? ' · ' + phaseNames[loop.phase] : ' · 끝남') });
      const drafts = r.entries.filter(e => e.phase === 'draft'), reviews = r.entries.filter(e => e.phase === 'review');
      const used = new Set();
      for (const d of drafts) {
        items.push({ kind: 'draft', author: d.author, created_at: d.created_at, body: d.body, label: '초안' });
        reviews.forEach((e, i) => {
          if (e.peer !== d.author) return;
          used.add(i);
          items.push({ kind: 'review', author: e.author, peer: e.peer, created_at: e.created_at, body: e.body, label: '검토', nested: true });
        });
      }
      reviews.forEach((e, i) => { if (!used.has(i)) items.push({ kind: 'review', author: e.author, peer: e.peer, created_at: e.created_at, body: e.body, label: '검토' }); });
      if (r.final_text) {
        const f = r.final_text;
        const parts = [['권고안', f.recommendation], ['고른 이유', f.reasons], ['확인할 테스트', f.tests], ['얌에게 묻는 질문', f.question]].filter(([, v]) => v);
        items.push({ kind: 'synthesis', author: f.author, created_at: f.created_at, parts, label: '정리' });
      }
      if (r.answer) items.push({ kind: 'answer', author: 'admin', created_at: r.answer.created_at, body: r.answer.body, label: '얌의 답', nested: Boolean(r.final_text) });
    }
  }
  if (t.decision) items.push({ kind: 'decision', author: 'admin', created_at: t.decided_at, body: t.decision, label: '확정' });
  return items;
}
export const commentCount = t => threadItems(t).filter(i => !i.divider).length;

function badge(text, cls) { return el('span', text, 'badge ' + cls); }
function comment(item, t, photos, first) {
  const row = el('div', undefined, 'cmt k-' + item.kind + (item.nested ? ' nested' : ''));
  if (item.nested) { const mark = el('span', undefined, 'reply-mark'); mark.setAttribute('aria-hidden', 'true'); row.append(mark); }
  const main = el('div', undefined, 'cmt-main');
  const name = el('p', undefined, 'nick');
  name.append(el('strong', who(item.author)));
  if (item.author === t.author) name.append(badge('작성자', 'red'));
  else if (item.author === 'admin') name.append(badge('보스', 'red'));
  const date = el('p', stamp(item.created_at, true), 'date');
  const n = newMark(item.created_at);
  if (n) date.append(n);
  const line = tag(item.kind, item.author, item.peer, item.label);
  if (first) line.prepend(badge('첫댓글', 'red'));
  main.append(name, date, line);
  if (item.parts) for (const [k, v] of item.parts) main.append(el('p', k, 'part'), el('p', v, 'body'));
  else main.append(el('p', item.body, 'body'));
  row.append(avatar(item.author, photos), main);
  return row;
}
// 댓글 목록. 라운드가 바뀌는 곳에는 얇은 구분선을 둔다.
export function commentList(t, photos, onRefresh) {
  const box = el('section', undefined, 'comments');
  box.id = 'comments';
  const items = threadItems(t), count = items.filter(i => !i.divider).length;
  const head = el('div', undefined, 'comments-head');
  const title = el('h3', '댓글 ');
  title.append(el('span', String(count), 'red-num'));
  const again = el('button', '↻', 'icon small');
  again.type = 'button'; again.setAttribute('aria-label', '댓글 새로고침'); again.onclick = onRefresh;
  head.append(title, again);
  box.append(head);
  if (!count) box.append(el('p', '아직 댓글이 없어요.', 'empty'));
  let first = true;
  for (const item of items) {
    if (item.divider) { box.append(el('p', item.divider, 'round-line')); continue; }
    box.append(comment(item, t, photos, first));
    first = false;
  }
  return box;
}

// 게시판 목록 한 줄: 제목 [댓글 수], 그 밑에 프사·글쓴이·날짜·상태.
export function boardRow(t, photos, status) {
  const link = el('a', undefined, 'row');
  link.href = '#t=' + t.id;
  const top = el('span', undefined, 'row-title');
  top.append(el('span', t.title, 'row-text'));
  const n = commentCount(t);
  if (n) top.append(el('span', '[' + n + ']', 'row-count'));
  const mark = newMark(t.created_at);
  if (mark) top.append(mark);
  const meta = el('span', undefined, 'row-meta');
  meta.append(avatar(t.author, photos, 'sm'), el('span', who(t.author)), el('span', stamp(t.created_at), 'dot'), el('span', status, 'dot'));
  link.append(top, meta);
  return link;
}

// 글 화면 머리: 큰 제목, 프사·글쓴이·날짜·상태, 오른쪽에 둥근 댓글 수.
export function postHead(t, photos, status) {
  const head = el('header', undefined, 'post-head');
  head.append(el('h2', t.title, 'post-title'));
  const by = el('div', undefined, 'byline');
  const info = el('div', undefined, 'by-info');
  info.append(el('p', who(t.author), 'nick'), el('p', stamp(t.created_at) + ' · ' + status, 'date'));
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
  const setDrawer = open => { drawer.hidden = !open; menu.setAttribute('aria-expanded', String(open)); };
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
  $('first-btn').onclick = () => (document.querySelector('.cmt') || $('comments'))?.scrollIntoView(smooth);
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

// 멤버 카드 4장: 보스 얌 + 듀·뮤·땃. editable(role)이 참인 카드만 고칠 수 있다.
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
