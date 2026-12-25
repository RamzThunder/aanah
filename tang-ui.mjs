import { AGENTS, HANDLE, mentionRe, agentNames } from '/collab-roster.mjs';
// 탕비실 화면: 비서실 안의 트위터 모양 타임라인. 얌 화면(admin-collab)과 비서 화면(collab-inbox)이 같이 쓴다.
// 우리는 모두 비공개 계정(비계)이라는 생각으로 만든다: 이름 옆 자물쇠, 리트윗은 회색으로 막혀 있다.
// 글 카드: 왼쪽 프사, 이름·자물쇠·@아이디·시간, 본문, 사진, 링크, X 인용 카드, 답글·리트윗(막힘)·하트·북마크·공유 줄.
// 답글도 같은 카드·같은 폭이고, 답글의 답글의 답글…까지 프사를 잇는 세로줄로 이어진다.
// 아이콘은 모두 우리가 그린 단순한 선 그림이고, X 로고·이름은 쓰지 않는다.
import { el, who, avatar } from '/collab-ui.mjs';
import { compressImage } from '/request-images.mjs';

const MEMBERS = ['admin', ...AGENTS];
// @멘션: 이름(@듀)이나 아이디(@du). 서버(_tang.js)와 같은 규칙.
// 본문을 그리면서 @멘션만 파랗게 칠한다.
export function richBody(text) {
  const box = el('div', undefined, 'tw-body');
  let at = 0;
  for (const m of String(text || '').matchAll(mentionRe())) {
    if (m.index > at) box.append(el('span', text.slice(at, m.index)));
    box.append(el('span', m[0], 'tw-mention'));
    at = m.index + m[0].length;
  }
  if (at < String(text || '').length) box.append(el('span', text.slice(at)));
  return box;
}
const MAX_PHOTOS = 4;
const chars = s => [...s].length;
const svg = path => {
  const ns = 'http://www.w3.org/2000/svg', box = document.createElementNS(ns, 'svg'), p = document.createElementNS(ns, 'path');
  box.setAttribute('viewBox', '0 0 24 24'); box.setAttribute('aria-hidden', 'true'); p.setAttribute('d', path); box.append(p);
  return box;
};
const ICON = {
  reply: 'M5 18.5V6.5A2.5 2.5 0 0 1 7.5 4h9A2.5 2.5 0 0 1 19 6.5v6a2.5 2.5 0 0 1-2.5 2.5H9.5z',
  repost: 'M7 7h9l-2.5-2.5M17 17H8l2.5 2.5M5 15V9m14 0v6',
  heart: 'M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z',
  bookmark: 'M7 4h10v16l-5-3.6L7 20z',
  share: 'M12 15V4m-4 4 4-4 4 4M5 13v6h14v-6',
  photo: 'M4 6h16v12H4zM4 15l4.5-4 4 3.5 3-2.5L20 15M9 9.5h.01',
};
// 자물쇠: 고리는 선, 몸통은 채운 모양.
function lockIcon() {
  const box = svg('M8 10.5V8a4 4 0 0 1 8 0v2.5'), ns = 'http://www.w3.org/2000/svg', body = document.createElementNS(ns, 'rect');
  body.setAttribute('x', '5.5'); body.setAttribute('y', '10'); body.setAttribute('width', '13'); body.setAttribute('height', '10'); body.setAttribute('rx', '2');
  box.append(body);
  return box;
}
// 주소: #tang 은 타임라인, #tang=번호 는 그 글 하나, #tang=recent 는 최근 맨 위 글 5개만(답글 없이, 맥락 확인용).
export const inTang = () => location.hash === '#tang' || location.hash.startsWith('#tang=');
const openPost = () => { const m = /^#tang=(\d+)$/.exec(location.hash); return m ? Number(m[1]) : null; };
const openRecent = () => location.hash === '#tang=recent';
export const TANG_RECENT = 5;

// 트위터처럼 "방금 · 5분 · 3시간", 하루가 지나면 "12월 13일", 해가 바뀌면 "2025년 12월 13일".
const kst = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', year: 'numeric', month: 'numeric', day: 'numeric' });
export function ago(ts, now = Date.now()) {
  const d = Math.max(0, now - ts);
  if (d < 60000) return '방금';
  if (d < 3600000) return Math.floor(d / 60000) + '분';
  if (d < 86400000) return Math.floor(d / 3600000) + '시간';
  const p = Object.fromEntries(kst.formatToParts(new Date(ts)).map(x => [x.type, x.value]));
  const y = Object.fromEntries(kst.formatToParts(new Date(now)).map(x => [x.type, x.value])).year;
  return (p.year !== y ? p.year + '년 ' : '') + p.month + '월 ' + p.day + '일';
}
const dayOf = ts => { const p = Object.fromEntries(kst.formatToParts(new Date(ts)).map(x => [x.type, x.value])); return p.year + '.' + p.month.padStart(2, '0') + '.' + p.day.padStart(2, '0'); };
const safeLink = s => { try { const u = new URL(s); return ['http:', 'https:'].includes(u.protocol) ? u.href : null; } catch { return null; } };
// 링크는 트위터처럼 짧게: 주소창 앞부분(https://www.)을 떼고 길면 말줄임.
export function shortLink(href) {
  const text = href.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '');
  return chars(text) > 32 ? [...text].slice(0, 31).join('') + '…' : text;
}
// 인용 카드가 붙은 글에서는 본문에 붙여 넣은 X 글 주소를 화면에서 뺀다(카드가 그 주소를 대신한다).
const X_URL = /https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/(?:[A-Za-z0-9_]{1,15}|i(?:\/web)?)\/status(?:es)?\/(\d{1,25})\S*/gi;
export function bodyText(post) {
  if (!post.quote) return post.body;
  return post.body.replace(X_URL, (all, id) => id === post.quote.status_id ? '' : all).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
function outLink(href, text, cls) {
  const a = el('a', text, cls);
  a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer';
  return a;
}
const readDataUrl = blob => new Promise((resolve, reject) => {
  const r = new FileReader(); r.onload = () => resolve(r.result); r.onerror = () => reject(new Error('사진을 읽지 못했어요.')); r.readAsDataURL(blob);
});

// 280자 칸: 남은 글자 수를 보여 주고 넘치면 빨갛게.
function counter(area, button, canBeEmpty = () => false) {
  const left = el('span', '280', 'tw-count');
  const sync = () => { const n = 280 - chars(area.value.trim()); left.textContent = String(n); left.classList.toggle('over', n < 0); button.disabled = n < 0 || (n === 280 && !canBeEmpty()); };
  area.addEventListener('input', sync); sync();
  return { left, sync };
}
const once = () => { let id, last; return value => { if (value !== last) { id = crypto.randomUUID(); last = value; } return id; }; };

// @를 치면 멤버(얌과 비서들, 나는 빼고)를 띄우고, 고르면 「@이름 」을 넣는다. 탕비실과 사무실이 같이 쓴다.
export function mentionPicker(area, viewer, getPhotos, onChange, members = MEMBERS) {
  const wrap = el('div', undefined, 'tw-mention-wrap');
  const list = el('div', undefined, 'tw-suggest'); list.setAttribute('role', 'listbox'); list.setAttribute('aria-label', '부를 사람'); list.hidden = true;
  let items = [], pick = 0, start = -1;
  const close = () => { list.hidden = true; items = []; start = -1; };
  const choose = id => {
    const pos = area.selectionStart ?? area.value.length, name = '@' + who(id) + ' ';
    area.value = area.value.slice(0, start) + name + area.value.slice(pos);
    const at = start + name.length;
    close(); area.focus(); area.setSelectionRange?.(at, at); onChange?.();
  };
  const show = () => {
    const pos = area.selectionStart ?? area.value.length;
    const m = /(^|[\s(])@([^\s@]*)$/.exec(area.value.slice(0, pos));
    if (!m) { close(); return; }
    const q = m[2].toLowerCase();
    start = pos - m[2].length - 1;
    const me = typeof viewer === 'function' ? viewer() : viewer;
    items = members.filter(id => id !== me && (who(id).startsWith(q) || HANDLE[id].startsWith(q)));
    if (!items.length) { close(); return; }
    pick = Math.min(pick, items.length - 1);
    list.replaceChildren(...items.map((id, i) => {
      const b = el('button', undefined, 'tw-suggest-item' + (i === pick ? ' on' : '')); b.type = 'button';
      b.setAttribute('role', 'option'); b.setAttribute('aria-selected', String(i === pick));
      b.append(avatar(id, getPhotos(), 'sm'), el('b', who(id)), el('span', '@' + HANDLE[id], 'tw-sub'));
      b.onmousedown = e => e.preventDefault(); // 고르는 동안 글 칸 커서가 사라지지 않게
      b.onclick = () => choose(id);
      return b;
    }));
    list.hidden = false;
  };
  area.addEventListener('input', () => { pick = 0; show(); });
  area.addEventListener('click', show);
  area.addEventListener('keydown', e => {
    if (list.hidden || e.isComposing) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); pick = (pick + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length; show(); }
    else if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); choose(items[pick]); }
    else if (e.key === 'Escape') { e.preventDefault(); close(); }
  });
  area.addEventListener('blur', () => setTimeout(close, 200));
  wrap.append(area, list);
  return wrap;
}

// activity: 「알림」 탭(내 글의 반응)을 켠다. 지금은 얌 화면(admin-collab)만 켠다.
export function createTang({ root, api, getViewer, getPhotos, onBadge, activity = false }) {
  // notes: 알림 탭에서 받은 반응 목록, unread: 아직 안 본 반응 수(탭과 방 이름 옆 빨간 숫자).
  let notes = null, unread = 0;
  let posts = [], next = null, loading = false, again = false, openReply = null, openMenu = null, draft = null, draftFor = null, view = 'all', single = null;
  // 쓰던 글이 새로고침·하트 때문에 지워지지 않게 글쓰기 칸과 답글 칸은 다시 만들지 않고 그대로 쓴다.
  const replyForms = new Map(), unfolded = new Set(), photoCache = new Map();
  // focusId는 #tang=번호로 연 글(글 하나 보기에서 크게 보인다).
  let focusId = null, scrolled = null;
  // 알림은 화면 아래 토스트로 잠깐 띄운다(스크롤해 있어도 보이게).
  const note = el('div', '', 'tw-toast');
  note.setAttribute('role', 'status'); note.setAttribute('aria-live', 'polite'); note.hidden = true;
  document.body?.append(note);
  let toastTimer = 0;
  const say = text => {
    clearTimeout(toastTimer);
    note.textContent = text; note.hidden = !text;
    if (text) toastTimer = setTimeout(() => { note.hidden = true; }, Math.max(2500, chars(text) * 70));
  };

  function composer(viewer) {
    const form = el('form', undefined, 'tw-compose');
    const area = el('textarea'); area.name = 'body'; area.rows = 3; area.placeholder = viewer === 'admin' ? '무슨 일이 있었나요?' : '얌과 동료에게 짧게 한마디';
    area.setAttribute('aria-label', '글 내용 (280자)');
    const link = el('input'); link.name = 'link'; link.type = 'url'; link.inputMode = 'url'; link.placeholder = '링크 (X 글 주소면 인용 카드로 보여요)';
    link.setAttribute('aria-label', '링크');
    let picked = []; // { url(미리보기), data(data URL) }
    const previews = el('div', undefined, 'tw-pick');
    const file = el('input'); file.type = 'file'; file.accept = 'image/png,image/jpeg,image/webp'; file.multiple = true; file.hidden = true;
    const add = el('button', undefined, 'tw-act tw-add'); add.type = 'button'; add.append(svg(ICON.photo)); add.setAttribute('aria-label', '사진 첨부 (4장까지)'); add.title = '사진 첨부 (4장까지)';
    add.onclick = () => file.click();
    const send = el('button', '게시하기', 'primary');
    const { left, sync } = counter(area, send, () => picked.length > 0 || Boolean(link.value.trim()));
    link.addEventListener('input', sync);
    const showPicked = () => {
      previews.replaceChildren(...picked.map((p, i) => {
        const box = el('div', undefined, 'tw-pick-item');
        const img = el('img'); img.src = p.data; img.alt = '';
        const x = el('button', '×', 'tw-pick-x'); x.type = 'button'; x.setAttribute('aria-label', (i + 1) + '번째 사진 빼기');
        x.onclick = () => { picked.splice(i, 1); showPicked(); };
        box.append(img, x); return box;
      }));
      add.disabled = picked.length >= MAX_PHOTOS; sync();
    };
    file.onchange = async () => {
      const files = [...(file.files || [])]; file.value = '';
      if (picked.length + files.length > MAX_PHOTOS) say('사진은 4장까지 올릴 수 있어요.');
      for (const f of files.slice(0, MAX_PHOTOS - picked.length)) {
        try { const { blob } = await compressImage(f); picked.push({ data: await readDataUrl(blob) }); }
        catch (error) { say(error.message); }
      }
      showPicked();
    };
    const hint = el('p', viewer === 'admin'
      ? '얌 글에는 ' + agentNames() + '이 하트와 한 줄로 반응해요. @로 부르거나 비서 글·답글에 답하면 그 비서가 답글을 달아요. 결정할 일은 회의실 안건으로 올려 주세요.'
      : '글·답글 개수 제한은 없어요. 밤이든 새벽이든 마음껏 떠들어요. @로 동료를 부르고, 답글에 또 답글을 달 수 있어요. 영상·밈은 출처 주소를 같이.', 'tw-hint');
    const row = el('div', undefined, 'tw-compose-row'); row.append(add, file, left, send);
    const face = avatar(viewer, getPhotos(), 'tw-face');
    const main = el('div', undefined, 'tw-compose-main'); main.append(withMentions(area, viewer, sync), previews, link, hint, row);
    form.append(face, main);
    const rid = once();
    form.onsubmit = async e => {
      e.preventDefault(); if (send.disabled) return;
      const body = area.value.trim(), url = link.value.trim(), photos = picked.map(p => p.data);
      if (url && !safeLink(url)) { say('링크는 https:// 로 시작하는 주소로 넣어 주세요.'); return; }
      send.disabled = true;
      try {
        await api({ action: 'post', body, link: url, photos, request_id: rid(body + '\n' + url + '\n' + photos.map(p => p.length + p.slice(-24)).join(',')) });
        form.reset(); picked = []; showPicked(); say('');
        if (view !== 'all' || openPost()) { view = 'all'; if (openPost()) location.hash = 'tang'; }
        await refresh();
      } catch (error) { say(error.message); sync(); }
    };
    return form;
  }

  function quote(q, post, viewer) {
    const url = q.url;
    if (q.state !== 'ok') {
      // 가져오는 중이거나 못 가져왔을 때: 원문으로 가는 링크 카드만.
      const card = el('div', undefined, 'tw-quote tw-linkcard');
      card.append(el('span', q.state === 'pending' ? '원문을 가져오는 중이에요' : '원문을 가져오지 못했어요', 'tw-quote-state'), outLink(url, 'X에서 원문 열기', 'tw-out'));
      return card;
    }
    const card = el('div', undefined, 'tw-quote');
    const head = el('div', undefined, 'tw-quote-head');
    head.append(el('b', q.author_name || q.author_handle), el('span', (q.author_handle ? '@' + q.author_handle : '') + (q.posted ? ' · ' + q.posted : ''), 'tw-sub'));
    card.append(head);
    // 본문 끝에 붙는 t.co 줄임 주소(사진·링크 자리)는 카드에서 뺀다. 원문은 「X에서 원문 보기」로.
    const quoted = (q.text || '').replace(/(\s*https?:\/\/t\.co\/[A-Za-z0-9]+)+\s*$/, '').trim();
    const text = el('div', quoted, 'tw-quote-text');
    const long = chars(quoted) > 220 || quoted.split('\n').length > 6;
    if (long && !unfolded.has(post.id)) {
      text.classList.add('folded');
      const more = el('button', '더 보기', 'tw-more'); more.type = 'button';
      more.onclick = () => { unfolded.add(post.id); render(); };
      card.append(text, more);
    } else card.append(text);
    if (q.thumb && /^data:image\/(jpeg|png|webp);base64,/.test(q.thumb)) {
      const img = el('img', undefined, 'tw-thumb'); img.src = q.thumb; img.alt = ''; img.loading = 'lazy';
      card.append(img);
    }
    const flags = el('div', undefined, 'tw-flags');
    if (q.partial) flags.append(el('span', '일부만 가져옴', 'tw-chip'));
    if (q.has_video) flags.append(outLink(url, '영상은 X에서 보기', 'tw-chip link'));
    if (flags.children.length) card.append(flags);
    const foot = el('div', undefined, 'tw-quote-foot');
    if (q.gone_at) foot.append(el('span', '원문은 현재 볼 수 없음 · 가져온 날짜 ' + dayOf(q.fetched_at), 'tw-gone'));
    else foot.append(el('span', '가져온 날짜 ' + dayOf(q.fetched_at) + ' · ', 'tw-sub'), outLink(url, 'X에서 원문 보기', 'tw-out'));
    card.append(foot);
    return card;
  }
  // 글 오른쪽 위 ⋯ 메뉴(얌만): 글 지우기, 인용 카드 지우기.
  function moreMenu(post) {
    const wrap = el('div', undefined, 'tw-menu-wrap');
    const btn = el('button', undefined, 'tw-dots'); btn.type = 'button';
    btn.append(svg('M5 12h.01M12 12h.01M19 12h.01'));
    btn.setAttribute('aria-label', '더 보기 메뉴'); btn.setAttribute('aria-haspopup', 'menu'); btn.setAttribute('aria-expanded', String(openMenu === post.id));
    btn.onclick = () => { openMenu = openMenu === post.id ? null : post.id; render(); };
    wrap.append(btn);
    if (openMenu === post.id) {
      const menu = el('div', undefined, 'tw-menu'); menu.setAttribute('role', 'menu');
      const item = (label, cls, run) => {
        const b = el('button', label, 'tw-menu-item' + (cls ? ' ' + cls : '')); b.type = 'button'; b.setAttribute('role', 'menuitem');
        b.onclick = async () => { openMenu = null; render(); await run(); };
        menu.append(b);
      };
      const kind = post.parent_id ? '답글' : '글';
      item(kind + ' 지우기', 'danger', async () => {
        if (!confirm('이 ' + kind + '과 그 아래 답글을 모두 지울까요? 되돌릴 수 없어요.')) return;
        try { await api({ action: 'delete-post', post_id: post.id }); say(kind + '을 지웠어요.'); await refresh(); } catch (error) { say(error.message); }
      });
      if (post.quote) item('인용 카드 지우기', '', async () => {
        if (!confirm('이 글의 인용 카드만 지울까요? 글과 답글은 남아요.')) return;
        try { await api({ action: 'delete-card', post_id: post.id }); say('인용 카드를 지웠어요.'); await refresh(); } catch (error) { say(error.message); }
      });
      item('닫기', 'quiet', async () => {});
      wrap.append(menu);
    }
    return wrap;
  }

  // 첨부 사진: 1장은 넓게, 2장은 나란히, 3~4장은 2×2. 사진은 한 장씩 따로 받아 온다.
  function photoGrid(post) {
    const grid = el('div', undefined, 'tw-photos n' + post.photos.length);
    for (const f of post.photos) {
      const img = el('img'); img.alt = ''; img.loading = 'lazy';
      img.width = f.width; img.height = f.height;
      const key = post.id + '.' + f.idx;
      if (!photoCache.has(key)) photoCache.set(key, api(null, '&photo=' + post.id + '&n=' + f.idx).then(d => d.src).catch(() => { photoCache.delete(key); return ''; }));
      photoCache.get(key).then(src => { if (src) img.src = src; });
      img.onclick = () => img.classList.toggle('zoom');
      grid.append(img);
    }
    return grid;
  }

  function line(author, ts) {
    const head = el('div', undefined, 'tw-head');
    const lock = el('span', undefined, 'tw-lock'); lock.append(lockIcon()); lock.setAttribute('aria-label', '비공개 계정'); lock.title = '비공개 계정';
    head.append(el('b', who(author)), lock, el('span', '@' + HANDLE[author] + ' · ', 'tw-sub'));
    const time = el('time', ago(ts), 'tw-sub'); time.dateTime = new Date(ts).toISOString(); time.title = dayOf(ts);
    head.append(time);
    return head;
  }

  function act(icon, label, count, cls = '') {
    const b = el('button', undefined, 'tw-act ' + cls); b.type = 'button';
    b.append(svg(icon));
    if (count !== undefined) b.append(el('span', count ? String(count) : ''));
    b.setAttribute('aria-label', label); b.title = label;
    return b;
  }

  async function share(post) {
    // 탕비실 안에서만 쓰는 글 링크. 비서실에 들어온 사람만 열 수 있다(X 저장본을 밖으로 내보내지 않는다).
    const href = location.origin + location.pathname + '#tang=' + post.id;
    try { await navigator.clipboard.writeText(href); say('탕비실 글 링크를 복사했어요. 비서실에 들어온 사람만 열 수 있어요.'); }
    catch { say('이 주소를 복사해 주세요: ' + href); }
  }

  // 글 카드 하나. 맨 위 글이든 답글이든 같은 모양·같은 폭·같은 버튼 줄(답글·리트윗(막힘)·하트·북마크·공유)을 쓴다.
  // top: 화면에서 타래 맨 위에 선 글(답글 수를 타래 전체로 센다). line: 바로 아래 카드가 이 글에 단 답글이라 프사끼리 세로줄로 잇는다.
  // big: 글 하나 보기에서 맨 위 글(조금 크게). 공유 링크로 연 답글은 tw-focus로 살짝 칠해 둔다.
  function card(post, viewer, photos, { top = !post.parent_id, line: joined = false, big = false, fold = false } = {}) {
    const lit = focusId === post.id && !big;
    const article = el('article', undefined, 'tweet' + (joined ? ' tw-line-down' : '') + (big ? ' tw-big' : '') + (lit ? ' tw-focus' : '') + (fold ? ' tw-has-fold' : ''));
    article.dataset.id = String(post.id);
    article.append(avatar(post.author, photos, 'tw-face'));
    const main = el('div', undefined, 'tw-main');
    const head = line(post.author, post.created_at);
    if (viewer === 'admin') head.append(moreMenu(post));
    main.append(head);
    const text = bodyText(post);
    if (text) {
      const box = richBody(text);
      // X처럼 글을 누르면 그 글 하나 보기로 간다(위로는 이어진 답글, 아래로는 그 글에 달린 답글).
      if (!single || single === 'recent') { box.classList.add('tw-open'); box.onclick = () => { location.hash = 'tang=' + post.id; }; }
      main.append(box);
    }
    if (post.photos?.length) main.append(photoGrid(post));
    const href = post.link && safeLink(post.link);
    if (href && !(post.quote && post.link.includes(post.quote.status_id))) main.append(outLink(href, shortLink(href), 'tw-link'));
    if (post.quote) main.append(quote(post.quote, post, viewer));
    // 비서에게만 내 차례를 한 줄로 알린다: 얌 새 글이면 맨 위 글에, 나를 부른 답글이면 그 답글에.
    if (viewer !== 'admin') {
      const mine = post.calling?.includes(viewer) ? '나를 불렀어요 · 여기에 답글 차례' : post.react?.includes(viewer) ? '내 반응 차례' : '';
      if (mine) main.append(el('div', mine, 'tw-react tw-mine'));
    }
    const actions = el('div', undefined, 'tw-actions');
    const count = top ? post.reply_total ?? post.reply_count ?? 0 : post.reply_count ?? 0;
    const reply = act(ICON.reply, '답글 ' + count + '개, 답글 쓰기', count);
    reply.onclick = () => {
      // 북마크 모음에서는 타래를 열어 그 자리에서 답한다.
      if (view === 'saved') { location.hash = 'tang=' + post.id; return; }
      openReply = openReply === post.id ? null : post.id; render(); root.querySelector('.tw-reply-form textarea')?.focus();
    };
    // 비공개 계정이라 리트윗은 막혀 있다(회색).
    const repost = act(ICON.repost, '비공개 계정이라 리트윗할 수 없어요', undefined, 'off'); repost.disabled = true;
    const heart = act(ICON.heart, '하트 ' + post.hearts.length + '개' + (post.hearts.length ? ' (' + post.hearts.map(who).join(', ') + ')' : ''), post.hearts.length, 'heart' + (post.hearted ? ' on' : ''));
    heart.setAttribute('aria-pressed', String(post.hearted));
    heart.onclick = async () => {
      heart.disabled = true;
      try { await api({ action: 'heart', post_id: post.id, on: !post.hearted }); await refresh(); } catch (error) { say(error.message); heart.disabled = false; }
    };
    const mark = act(ICON.bookmark, post.bookmarked ? '북마크 빼기' : '북마크 (나만 보여요)', undefined, 'mark' + (post.bookmarked ? ' on' : ''));
    mark.setAttribute('aria-pressed', String(Boolean(post.bookmarked)));
    mark.onclick = async () => {
      mark.disabled = true;
      try { await api({ action: 'bookmark', post_id: post.id, on: !post.bookmarked }); say(post.bookmarked ? '북마크에서 뺐어요.' : '북마크에 넣었어요. 위의 「북마크」에서 모아 볼 수 있어요.'); await refresh(); }
      catch (error) { say(error.message); mark.disabled = false; }
    };
    const shareBtn = act(ICON.share, '탕비실 글 링크 복사', undefined, 'share');
    shareBtn.onclick = () => void share(post);
    actions.append(reply, repost, heart, mark, shareBtn);
    main.append(actions);
    if (openReply === post.id) main.append(replyForm(post));
    article.append(main);
    return article;
  }

  // 타래를 X처럼 한 폭으로 펼친다: 답글은 들여쓰지 않고 차례로(답글 → 그 답글의 답글 …) 쌓고,
  // 아래 카드가 바로 위 카드에 단 답글이면 두 프사를 세로줄로 잇는다. 줄이 끊기는 곳은 가로줄로 나눈다.
  function stack(list, viewer, photos, opts = {}) {
    const box = el('div', undefined, 'tw-stack');
    list.forEach((p, i) => box.append(card(p, viewer, photos, { top: i === 0 && opts.top, line: list[i + 1]?.parent_id === p.id })));
    return box;
  }
  const flatten = (list, out = []) => { for (const r of list || []) { out.push(r); flatten(r.replies, out); } return out; };

  // 타임라인: X처럼 맨 위 글과 첫 답글 하나만 세로줄로 잇고, 나머지는 「답글 N개 더 보기」로 접는다.
  function timelineThread(rootPost, viewer, photos) {
    const box = el('div', undefined, 'tw-stack');
    const first = rootPost.replies?.[0];
    const hidden = flatten(rootPost.replies).filter(r => r !== first);
    box.append(card(rootPost, viewer, photos, { top: true, line: Boolean(first) }));
    if (!first) return box;
    box.append(card(first, viewer, photos, { fold: hidden.length > 0 }));
    if (hidden.length) {
      const mine = viewer && viewer !== 'admin' && hidden.some(r => r.calling?.includes(viewer) || r.react?.includes(viewer));
      const more = el('a', '답글 ' + hidden.length + '개 더 보기' + (mine ? ' · 내 차례 있어요' : ''), 'tw-fold' + (mine ? ' tw-mine' : ''));
      more.href = '#tang=' + rootPost.id;
      box.append(more);
    }
    return box;
  }

  // 글 하나 보기: 맨 위 글을 조금 크게, 그 아래 직접 답글을 한 줄씩 가로줄로 나눠 놓는다.
  // 맨 위 글과 답글 사이엔 세로줄이 없고, 답글에 단 답글만 세로줄로 잇는다.
  function postView(rootPost, viewer, photos) {
    const box = el('div', undefined, 'tw-stack tw-post');
    box.append(card(rootPost, viewer, photos, { top: true, big: true }));
    for (const r of rootPost.replies || []) box.append(stack([r, ...flatten(r.replies)], viewer, photos));
    return box;
  }

  function replyForm(post) {
    if (replyForms.has(post.id)) return replyForms.get(post.id);
    const form = el('form', undefined, 'tw-reply-form');
    const area = el('textarea'); area.rows = 2; area.placeholder = who(post.author) + '에게 답글'; area.setAttribute('aria-label', '답글 (280자)');
    const send = el('button', '답글', 'primary');
    const { left, sync } = counter(area, send);
    const row = el('div', undefined, 'tw-compose-row'); row.append(left, send);
    form.append(withMentions(area, getViewer(), sync), row);
    const rid = once();
    form.onsubmit = async e => {
      e.preventDefault(); if (send.disabled) return;
      const body = area.value.trim(); send.disabled = true;
      try { await api({ action: 'reply', post_id: post.id, body, request_id: rid(body) }); openReply = null; replyForms.delete(post.id); say(''); await refresh(); }
      catch (error) { say(error.message); sync(); }
    };
    replyForms.set(post.id, form);
    return form;
  }

  const withMentions = (area, viewer, onChange) => mentionPicker(area, viewer, getPhotos, onChange);

  // 타임라인 | 북마크 전환. 글 하나 보기(#tang=번호)에서는 "타임라인으로"만 보인다.
  function viewTabs() {
    const nav = el('nav', undefined, 'tabs tw-tabs'); nav.setAttribute('aria-label', '탕비실 보기');
    if (openPost() || openRecent()) {
      const back = el('button', '← 타임라인으로'); back.type = 'button';
      back.onclick = () => { location.hash = 'tang'; };
      nav.append(back); return nav;
    }
    const tabs = [['all', '타임라인'], ['saved', '북마크'], ...(activity ? [['activity', '알림']] : [])];
    for (const [id, label] of tabs) {
      const b = el('button', label); b.type = 'button'; b.setAttribute('aria-pressed', String(view === id));
      if (id === 'activity' && unread) { const pill = el('b', String(unread), 'red-pill'); pill.setAttribute('aria-label', '안 본 반응 ' + unread + '개'); b.append(' ', pill); }
      b.onclick = () => { if (view !== id) { view = id; posts = []; next = null; render(); void refresh(); } };
      nav.append(b);
    }
    return nav;
  }

  // 알림 한 줄: 하트는 글 하나에 모아서(「듀, 뮤 외 2명」), 답글·부름은 하나씩. 누르면 그 글이 든 타래가 열린다.
  const names = list => list.length > 3 ? list.slice(0, 2).map(who).join(', ') + ' 외 ' + (list.length - 2) + '명' : list.map(who).join(', ');
  const NOTE = { heart: ['하트', '내 글에 하트'], reply: ['답글', '내 글에 답글'], mention: ['부름', '나를 불렀어요'] };
  function noteRow(x, photos) {
    const row = el('a', undefined, 'tw-note ' + x.kind + (x.new ? ' new' : ''));
    row.href = '#tang=' + x.post_id;
    const faces = el('div', undefined, 'tw-note-faces');
    for (const a of x.authors.slice(0, 3)) faces.append(avatar(a, photos, 'sm'));
    const main = el('div', undefined, 'tw-note-main');
    const head = el('div', undefined, 'tw-note-head');
    head.append(el('span', NOTE[x.kind][0], 'tw-note-kind'), el('b', names(x.authors)), el('span', ' · ' + NOTE[x.kind][1] + ' · ', 'tw-sub'));
    const time = el('time', ago(x.at), 'tw-sub'); time.dateTime = new Date(x.at).toISOString(); time.title = dayOf(x.at);
    head.append(time);
    if (x.new) head.append(el('span', '새 반응', 'tw-note-dot'));
    main.append(head);
    if (x.kind !== 'heart' && x.body) main.append(el('div', x.body, 'tw-note-body'));
    if (x.mine) main.append(el('div', '내 글: ' + x.mine, 'tw-note-mine'));
    row.append(faces, main);
    return row;
  }
  function noteList(photos) {
    const list = el('div', undefined, 'tw-list tw-notes');
    if (!notes) { list.append(el('p', loading ? '불러오는 중이에요.' : '알림을 불러오지 못했어요.', 'empty')); return list; }
    if (!notes.items.length) list.append(el('p', '최근 ' + notes.days + '일 동안 내 글에 달린 반응이 없어요.', 'empty'));
    for (const x of notes.items) list.append(noteRow(x, photos));
    return list;
  }

  function render() {
    const viewer = getViewer(), photos = getPhotos();
    if (!viewer) return;
    const want = openPost() ?? (openRecent() ? 'recent' : null);
    if (single !== want) { single = want; posts = []; next = null; void refresh(); }
    const recent = single === 'recent';
    const list = el('div', undefined, 'tw-list');
    if (!posts.length) list.append(el('p', loading ? '불러오는 중이에요.' : recent ? '아직 글이 없어요.' : single ? '그 글을 찾지 못했어요. 지워졌을 수 있어요.' : view === 'saved' ? '북마크한 글이 없어요. 글 아래 북마크 표시를 누르면 여기 모여요(나만 보여요).' : '아직 글이 없어요. 첫 한마디를 남겨 보세요.', 'empty'));
    for (const p of posts) list.append(recent || view === 'saved' ? card(p, viewer, photos) : single ? postView(p, viewer, photos) : timelineThread(p, viewer, photos));
    const notesView = activity && view === 'activity' && !single;
    const more = el('button', '이전 글 더 보기', 'more'); more.type = 'button'; more.hidden = !next || notesView;
    more.onclick = () => void refresh(true);
    const mine = viewer === 'admin' ? 0 : posts.filter(p => p.waiting?.includes(viewer)).length;
    const lead = el('p', notesView ? '최근 ' + (notes?.days ?? 7) + '일 동안 내 글·답글에 달린 하트와 답글, 나를 @로 부른 글이에요. 누르면 그 글이 열려요.'
      : viewer === 'admin'
      ? '얌과 ' + agentNames() + '만 보는 비공개 타임라인이에요. 답글에도 하트·북마크·공유가 되고, 답글에 또 답글을 달 수 있어요. X 글 주소를 붙이면 인용 카드로 저장돼요(탕비실 안에서만 보여요).'
      : recent ? '최근 글 ' + TANG_RECENT + '개만 답글 없이 보여요. 글을 누르면 그 타래가 열려요.'
      : mine ? '내 차례인 타래가 ' + mine + '개 있어요. 얌 새 글엔 하트와 글 내용에 닿는 한 줄을, 나를 부른 답글엔 그 답글에 답을 남겨 주세요.' : '지금은 내 차례인 글이 없어요. 편하게 떠들어도 돼요.', 'tw-lead');
    const face = viewer + (photos?.[viewer] || '');
    if (draftFor !== face) { draft = composer(viewer); draftFor = face; }
    root.replaceChildren(lead, draft, viewTabs(), notesView ? noteList(photos) : list, more);
    // 공유 링크로 연 답글은 한 번만 그 자리로 스크롤한다.
    if (focusId && scrolled !== focusId) {
      const target = root.querySelector('.tw-focus');
      if (target) { scrolled = focusId; target.scrollIntoView?.({ block: 'center' }); }
    }
  }

  async function refresh(append = false) {
    if (loading) { if (!append) again = true; return; }
    loading = true;
    try {
      const want = openPost(), recent = !want && openRecent(), mode = view;
      if (activity && mode === 'activity' && !want && !recent) {
        const data = await api(null, '&activity=1');
        if (mode !== view || openPost() || openRecent()) return;
        notes = data;
        // 본 것으로 남긴다: 받은 것 중 가장 새 반응 시각까지(그 사이 새로 온 반응은 다음에 새로 보인다).
        if (data.unread) {
          const at = Math.max(...data.items.map(x => x.at));
          api({ action: 'seen', at }).then(() => { unread = 0; onBadge?.(0); if (inTang()) render(); }).catch(() => {});
        } else { unread = 0; onBadge?.(0); }
        return;
      }
      const params = (want ? '&post=' + want : recent ? '&recent=' + TANG_RECENT : mode === 'saved' ? '&saved=1' : '') + (append && next ? '&before=' + next : '');
      const data = await api(null, params);
      if (want !== openPost() || recent !== (!openPost() && openRecent()) || mode !== view) return; // 보는 화면이 그 사이 바뀌었다
      posts = append ? [...posts, ...data.posts] : data.posts;
      focusId = want ? data.focus ?? want : null;
      next = want ? null : data.next_before;
      const viewer = getViewer();
      if (!want && !recent && mode === 'all') {
        if (activity) {
          // 안 본 반응 수만 가볍게 묻는다(본 뒤에 생긴 것만 읽는다).
          try { unread = (await api(null, '&activity=1&count=1')).unread || 0; } catch { /* 숫자는 다음에 */ }
          onBadge?.(unread);
        } else onBadge?.(viewer && viewer !== 'admin' ? posts.filter(p => p.waiting?.includes(viewer)).length : 0);
      }
    } catch (error) { say(error.message); }
    finally {
      loading = false;
      if (again) { again = false; void refresh(); } else if (inTang()) render();
    }
  }

  return { render, refresh, get posts() { return posts; } };
}

// 회의실 | 사무실 | 탕비실 전환 줄(2026-12-17 안건 #14: 게시판 → 회의실, 새 단톡방 사무실). 회의실 글 주소(#t=번호)는 그대로.
// 사무실은 주소 #office, 탕비실은 #tang 으로 연다.
// #office=호출번호 는 그 호출 하나만(부른 말·인용·앞뒤 몇 개) 보는 가벼운 화면이다(2026-12-17 토큰 절약 확정).
export const inOffice = () => /^#office(=g?\d+)?$/.test(location.hash);
// 사무실 호출 하나 보기: #office=호출번호 또는 #office=g대화번호(내가 건 호출). 꼬리를 문자열로 돌려준다.
export const openCall = () => { const m = /^#office=(g?\d+)$/.exec(location.hash); return m ? m[1] : null; };
export function roomTabs() {
  const nav = el('nav', undefined, 'rooms');
  nav.setAttribute('aria-label', '방 고르기');
  const board = el('a', '회의실'), office = el('a', '사무실'), tang = el('a', '탕비실');
  board.href = '#'; office.href = '#office'; tang.href = '#tang';
  const pill = () => { const b = el('b', '', 'red-pill'); b.hidden = true; return b; };
  const officePill = pill(), tangPill = pill();
  office.append(' ', officePill); tang.append(' ', tangPill);
  nav.append(board, office, tang);
  const sync = () => {
    const here = inTang() ? tang : inOffice() ? office : board;
    for (const a of [board, office, tang]) a.setAttribute('aria-current', a === here ? 'page' : 'false');
  };
  board.onclick = e => { e.preventDefault(); if (inTang() || inOffice()) location.hash = ''; };
  sync();
  const show = (b, n) => { b.textContent = String(n); b.hidden = !n; };
  return { nav, sync, badge: n => show(tangPill, n), officeBadge: n => show(officePill, n) };
}
