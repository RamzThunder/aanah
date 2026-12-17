import { sections, memberCards, memberStrip, photoMap, boardRow, postHead, commentList, pinned, openId, wireChrome, setDock, seenBook, visit, leave } from '/collab-ui.mjs';
import { createTang, inTang, inOffice, roomTabs } from '/tang-ui.mjs';
import { createOffice } from '/office-ui.mjs';
import { createMorning, inMorning } from '/morning-ui.mjs';
import { adminHeaders, ownerLoginMode } from '/admin-login.mjs';
import { AGENTS, LABELS } from '/collab-roster.mjs';
const book = seenBook('admin');
const $ = id => document.getElementById(id);
const key = 'aanah-admin-key';
const fragment = new URLSearchParams(location.hash.slice(1));
const pendingTtatHash = fragment.get('ttat');
let imported = null;
try {
  const raw=fragment.get('draft');
  const value=raw && raw.length<=5000 ? JSON.parse(raw) : null;
  if (value && typeof value.title==='string' && value.title.trim() && value.title.length<=120 &&
      typeof value.body==='string' && value.body.trim() && value.body.length<=3000 &&
      typeof value.id==='string' && /^[A-Za-z0-9_-]{8,80}$/.test(value.id)) imported=value;
} catch { /* invalid draft fragment, don't import */ }
let importedFingerprint = '';
if (pendingTtatHash || fragment.has('draft')) history.replaceState(null,'',location.pathname+location.search);

const labels = LABELS;
// 새 글의 「의견을 받을 비서」 고르기 칸(명단은 collab-roster.mjs).
for (const a of AGENTS) {
  const box = document.createElement('label'), input = document.createElement('input');
  input.type = 'checkbox'; input.name = 'assignee'; input.value = a;
  box.append(input, ' ' + labels[a]); $('assignee-picks').append(box);
}
let loginMode = 'pending';
let reviewing = false, next = null, loading = false, rerun = false, loaded = [], photos = {}, members = [];
const label = who => labels[who] || '비서';
const when = timestamp => new Date(timestamp).toLocaleString('ko-KR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Seoul' });
const notice = value => { $('notice').textContent = value; };

async function api(body, params = '') {
  const path = loginMode === 'access' ? '/api/owner/collab' : '/api/admin/collab';
  const res = await fetch(path + params, {
    method: body ? 'POST' : 'GET',
    headers: { ...adminHeaders(), ...(body && { 'content-type': 'application/json' }) },
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    sessionStorage.removeItem(key);
    $('board').hidden = true;
    $('dock').hidden = true;
    $('login').hidden = loginMode !== 'password';
  }
  if (!res.ok) throw new Error(data.error || '협업함에 연결하지 못했어요.');
  return data;
}
function el(tag, value, css) {
  const node = document.createElement(tag);
  if (value !== undefined) node.textContent = value;
  if (css) node.className = css;
  return node;
}
function formFor(topic, action, title, buttonText) {
  const form = el('form'), heading = el('label', title), area = el('textarea'), button = el('button', buttonText);
  area.required = true; area.maxLength = action === 'decide' ? 1600 : 3000; area.rows = 2;
  heading.append(area); form.append(heading, button);
  let requestId; let lastBody;
  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (button.disabled) return;
    button.disabled = true;
    const body = area.value;
    if (lastBody !== body) requestId = crypto.randomUUID();
    lastBody = body;
    try {
      await api(action === 'decide' ? { id: topic.id, action, decision: body } : { id: topic.id, action, body, request_id: requestId });
      form.reset();
      await load();
    } catch (error) { notice(error.message); }
    finally { button.disabled = false; }
  });
  return form;
}

function startForm(topic) {
  const form = el('form'), field = el('label','정리 담당'), select = el('select'), btn = el('button','토론 시작','primary');
  for (const who of topic.assignees) {
    const option = el('option',label(who)); option.value = who; select.append(option);
  }
  if (topic.assignees.includes('ttat')) select.value = 'ttat';
  field.append(select); form.append(field,btn);
  form.onsubmit = async e => {
    e.preventDefault();
    if (btn.disabled) return;
    btn.disabled = true;
    try { await api({action:'start-round',id:topic.id,lead:select.value}); await load(); }
    catch (error) { notice(error.message); }
    finally { btn.disabled = false; }
  };
  return form;
}

// 얌 차례: 비서들이 물은 질문에 답하면 다음 라운드가 열리고, 확정하면 안건이 닫힌다.
function answerForm(topic) {
  const loop = topic.round, box = el('div',undefined,'ask');
  if (loop.question) box.append(el('p','비서들이 묻는 것','meta'),el('p',loop.question,'body'));
  const form = el('form'), field = el('label','얌의 답 (다음 라운드에서 비서들이 이 답을 보고 다시 토론해요)'), area = el('textarea');
  area.required = true; area.maxLength = 3000; area.rows = 3; field.append(area);
  const leadField = el('label','다음 라운드 정리 담당'), select = el('select');
  for (const who of topic.assignees) { const o = el('option',label(who)); o.value = who; select.append(o); }
  select.value = loop.lead; leadField.append(select);
  const button = el('button','답하고 다음 라운드 열기','primary');
  form.append(field, leadField, button);
  let requestId, last;
  form.onsubmit = async e => {
    e.preventDefault();
    if (button.disabled) return;
    button.disabled = true;
    const fingerprint = area.value + '|' + select.value;
    if (fingerprint !== last) requestId = crypto.randomUUID();
    last = fingerprint;
    try { await api({ action:'answer', id:topic.id, body:area.value, lead:select.value, request_id:requestId }); form.reset(); await load(); }
    catch (error) { notice(error.message); }
    finally { button.disabled = false; }
  };
  box.append(form, formFor(topic, 'decide', '확정 내용 (이걸로 정하고 안건을 닫아요)', '확정하고 닫기'));
  return box;
}


// 멤버 카드 4장(메뉴 안)과 목록 맨 위 프사 줄. 얌은 모든 카드를 고칠 수 있다.
function renderMembers(list) {
  if (!list) return;
  members = list; photos = photoMap(list);
  $('members').replaceChildren(memberCards(list, {
    editable: () => true,
    save: async input => { const data = await api({ action:'profile', ...input }); renderMembers(data.members); renderView(); },
  }));
  $('strip').replaceChildren(memberStrip(list, () => chrome.setDrawer(true)));
}

// 방금 연결을 끊은 비서. 다시 그린 줄에 "새 링크를 만들어 주세요"를 띄운다.
let justCut = null;
function agentPanel(agents) {
  const panel = $('agents');
  panel.replaceChildren(el('h2','비서 연결 (한 번만 하면 돼요)','drawer-title'),
    el('p','비서마다 연결 링크를 한 번 열어 두면, 그 브라우저가 앞으로 참가하는 모든 안건에 계속 들어와요. 쓸 때마다 다시 1년으로 늘어나서, 쓰는 동안은 끊기지 않아요. 링크는 24시간 안에 한 번만 쓸 수 있어요.','meta'),
    el('p','브라우저가 없는 정기 확인은 /api/collab-turns?for=du 처럼 열어서 누구 차례인지 볼 수 있어요(제목·내용은 안 보여요).','meta'));
  const list = el('div',undefined,'agents');
  for (const role of AGENTS) {
    const info = agents?.[role] || { sessions:0, last_seen:null };
    const row = el('div',undefined,'agent-row'), result = el('div',undefined,'connection-result');
    result.setAttribute('aria-live','polite');
    const make = el('button', info.sessions ? '링크 새로 만들기' : '연결 링크 만들기');
    const cut = el('button','연결 끊기');
    row.append(el('strong',label(role)), el('span', info.sessions ? '연결됨 · 마지막 접속 ' + (info.last_seen ? when(info.last_seen) : '없음') : '아직 연결 안 됨','meta'), make);
    if (info.sessions) row.append(cut);
    row.append(result);
    if (justCut === role && !info.sessions) { result.textContent = '연결을 끊었어요. 다시 붙이려면 「연결 링크 만들기」로 새 링크를 만들어 이 비서 브라우저에서 열어 주세요.'; justCut = null; }
    make.onclick = async () => {
      if (make.disabled) return;
      make.disabled = true;
      try {
        const { code } = await api({ action:'agent-invite', role });
        const link = new URL('/collab-inbox', location.origin); link.hash = 'invite=' + code;
        const field = el('input'); field.type = 'text'; field.readOnly = true; field.value = link.href;
        field.setAttribute('aria-label', label(role)+' 고정 연결 링크');
        const copy = el('button','링크 복사');
        copy.onclick = async () => { try { await navigator.clipboard.writeText(link.href); copy.textContent = '복사됨'; } catch { field.select(); } };
        const copyCode = el('button','초대 코드 복사');
        copyCode.onclick = async () => {
          try { await navigator.clipboard.writeText(code); copyCode.textContent = '코드 복사됨'; }
          catch { field.focus(); field.setSelectionRange(field.value.length-code.length,field.value.length); }
        };
        result.replaceChildren(field, copy, copyCode);
      } catch (error) { result.textContent = error.message; }
      finally { make.disabled = false; }
    };
    cut.onclick = async () => {
      if (!confirm(label(role)+'의 고정 연결을 모두 끊을까요? 다시 쓰려면 새 링크를 열어야 해요.')) return;
      cut.disabled = true;
      try { await api({ action:'agent-revoke', role }); justCut = role; await load(); }
      catch (error) { result.textContent = error.message; cut.disabled = false; }
    };
    list.append(row);
  }
  panel.append(list);
}

// 메뉴 안의 휴지통. 지운 글을 되살리거나 완전히 지운다.
function trashPanel(list = []) {
  const panel = $('trash');
  panel.replaceChildren(el('h2', '휴지통 (' + list.length + ')', 'drawer-title'),
    el('p', '지운 글은 여기로 와요. 비서 화면과 차례 목록에서는 빠져요. 「완전 삭제」는 댓글까지 모두 지우고 되돌릴 수 없어요.', 'meta'));
  if (!list.length) { panel.append(el('p', '휴지통이 비어 있어요.', 'empty')); return; }
  const box = el('div', undefined, 'agents');
  for (const item of list) {
    const row = el('div', undefined, 'agent-row trash-row'), result = el('div', undefined, 'connection-result');
    result.setAttribute('aria-live', 'polite');
    const back = el('button', '되살리기'), purge = el('button', '완전 삭제', 'danger');
    row.append(el('strong', item.title), el('span', '지운 때 ' + when(item.trashed_at), 'meta'), back, purge, result);
    back.onclick = async () => {
      back.disabled = true;
      try { await api({ action: 'restore', id: item.id }); await load(); }
      catch (error) { result.textContent = error.message; back.disabled = false; }
    };
    purge.onclick = async () => {
      if (!confirm('「' + item.title + '」을 정말 완전히 지울까요? 댓글과 토론 기록까지 모두 사라지고 되돌릴 수 없어요.')) return;
      purge.disabled = true;
      try { await api({ action: 'purge', id: item.id }); await load(); }
      catch (error) { result.textContent = error.message; purge.disabled = false; }
    };
    box.append(row);
  }
  panel.append(box);
}

// 메뉴 안의 「비서실 옮기기」. 다른 사이트(예: 미리보기)에서 내보낸 파일을 이 사이트로 가져온다.
// 비서 연결은 파일에 들어가지 않으니, 가져온 뒤 「비서 연결」에서 새로 만든다.
let transferReady = false;
function transferPanel() {
  transferReady = true;
  const panel = $('transfer'), result = el('p', '', 'meta');
  result.setAttribute('aria-live', 'polite');
  const out = el('button', '내보내기'), pick = el('button', '가져오기'), file = el('input');
  file.type = 'file'; file.accept = 'application/json,.json'; file.hidden = true;
  out.type = pick.type = 'button';
  const buttons = el('div', undefined, 'transfer-buttons');
  panel.replaceChildren(el('h2', '비서실 옮기기', 'drawer-title'),
    el('p', '「내보내기」는 이 사이트의 글, 토론 기록, 댓글, 멤버 카드와 프사, 휴지통을 파일 하나로 받아요. 다른 사이트의 「가져오기」에서 그 파일을 고르면 옮겨져요. 이미 있는 글은 건너뛰고, 비서 연결은 옮겨지지 않아요.', 'meta'),
    buttons, result, file);
  buttons.append(out, pick);
  out.onclick = async () => {
    out.disabled = true;
    try {
      const data = await api(null, '?transfer=1');
      const day = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' }).replaceAll('-', '');
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
      link.download = '비서실-' + location.hostname + '-' + day + '.json';
      document.body.append(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(link.href), 10000);
      result.textContent = '글 ' + data.topics.length + '개를 파일로 받았어요.';
    } catch (error) { result.textContent = error.message; }
    finally { out.disabled = false; }
  };
  pick.onclick = () => file.click();
  file.onchange = async () => {
    const chosen = file.files?.[0];
    file.value = '';
    if (!chosen) return;
    let data;
    try { data = JSON.parse(await chosen.text()); } catch { result.textContent = '비서실 내보내기 파일이 아니에요.'; return; }
    const count = Array.isArray(data?.topics) ? data.topics.length : 0;
    if (!confirm('파일의 글 ' + count + '개와 멤버 카드를 이 사이트(' + location.hostname + ')에 넣을까요? 이미 있는 글은 건너뛰고, 비서 연결은 옮겨지지 않아요.')) return;
    pick.disabled = true;
    try {
      const done = await api(data, '?transfer=1');
      const added = done.added?.topics || 0;
      result.textContent = '글 ' + added + '개를 새로 넣었어요.' + (count > added ? ' ' + (count - added) + '개는 이미 있어서 건너뛰었어요.' : '') + ' 비서 연결은 「비서 연결」에서 새로 만들어 주세요.';
      await load();
    } catch (error) { result.textContent = error.message; }
    finally { pick.disabled = false; }
  };
}

// 글 화면의 삭제 버튼. 바로 지우지 않고 휴지통으로 옮긴다.
function postTools(topic) {
  const tools = el('div', undefined, 'post-tools'), del = el('button', '삭제', 'danger');
  del.type = 'button';
  del.onclick = async () => {
    if (!confirm('정말 지울까요? 휴지통으로 옮겨요. 메뉴(☰)의 휴지통에서 되살리거나 완전히 지울 수 있어요.')) return;
    del.disabled = true;
    try { await api({ action: 'trash', id: topic.id }); location.hash = ''; await load(); notice('「' + topic.title + '」을 휴지통으로 옮겼어요.'); }
    catch (error) { notice(error.message); del.disabled = false; }
  };
  tools.append(del);
  return tools;
}

function connections(topic) {
  const details = el('details',undefined,'round');
  details.append(el('summary','이 안건만 연결 (예전 방식)'),el('p','보통은 메뉴(☰)의 「비서 연결」을 한 번만 하면 돼요. 이건 이 안건에만 접근하는 30분짜리 일회용 링크예요.','meta'));
  for (const role of topic.assignees) {
    const line=el('div',undefined,'connection');
    const invite=el('button',label(role)+' 연결 링크 만들기');
    const revoke=el('button',label(role)+' 연결 끊기');
    const result=el('div',undefined,'connection-result');
    result.setAttribute('aria-live','polite');
    if(!topic.decision)line.append(invite);
    if (!topic.decision && role==='ttat' && /^[a-f0-9]{64}$/.test(pendingTtatHash||'')) {
      const register=el('button','이 안건에 땃 예약 연결','primary');
      register.onclick=async()=>{
        if(register.disabled || !confirm('이 안건에서 땃이 자기 차례를 확인하고 답할 수 있도록 3일간 허용할까요?'))return;
        register.disabled=true;
        try {
          await api({action:'register-runner',id:topic.id,role,hash:pendingTtatHash});
          result.textContent='땃 예약 연결을 등록했어요. 이제 땃의 차례 확인을 시험할 수 있어요.';
        }catch(err){result.textContent=err.message;register.disabled=false;}
      };
      line.append(register);
      details.open=true;
    }
    line.append(revoke,result); details.append(line);
    invite.onclick=async()=>{
      if(invite.disabled)return;
      invite.disabled=true;
      try {
        const { code }=await api({action:'invite-browser',id:topic.id,role});
        const link=new URL('/collab-inbox',location.origin);link.hash='invite='+code;
        result.replaceChildren();
        const field=el('input');field.type='text';field.readOnly=true;field.value=link.href;
        field.setAttribute('aria-label',label(role)+' 일회용 연결 링크');
        const copy=el('button','링크 복사');
        copy.onclick=async()=>{try{await navigator.clipboard.writeText(link.href);copy.textContent='복사됨';}catch{field.select();}};
        result.append(field,copy);
      }catch(err){result.textContent=err.message;}
      finally{invite.disabled=false;}
    };
    revoke.onclick=async()=>{
      if(!confirm(label(role)+'의 기존 세션과 미사용 링크를 끊을까요?'))return;
      revoke.disabled=true;
      try {await api({action:'revoke-browser',id:topic.id,role});result.textContent='연결을 끊었어요.';}
      catch(err){result.textContent=err.message;}
      finally{revoke.disabled=false;}
    };
  }
  return details;
}



// 글 화면: 제목·글쓴이 → 본문 → 댓글(비서 의견, 정리, 얌의 답) → 댓글쓰기(지금 할 수 있는 일).
function post(topic) {
  const article = el('article', undefined, 'post');
  const since = visit(book, topic.id);
  article.append(postHead(topic, photos));
  const pin = pinned(topic);
  if (pin) article.append(pin);
  article.append(el('div', topic.body, 'post-body body'));
  const loop = topic.round;
  const state = '참가: ' + topic.assignees.map(label).join(', ') +
    (loop && !topic.decision ? ' · 정리 담당: ' + label(loop.lead) + (loop.waiting.length ? ' · 지금 차례: ' + loop.waiting.map(label).join(', ') : '') : '');
  article.append(postTools(topic), el('p', state, 'post-state'), commentList(topic, photos, () => void load(), { since, viewer: 'admin' }));
  const write = el('section', undefined, 'write');
  write.id = 'write';
  write.append(el('h3', '댓글쓰기', 'write-title'));
  if (topic.decision) {
    write.append(el('p', '확정된 글이에요. 더 쓸 차례가 없어요.', 'empty'));
  } else if (loop?.phase === 'complete') {
    write.append(answerForm(topic));
  } else if (loop) {
    write.append(el('p', (loop.waiting.length ? loop.waiting.map(label).join(', ') + '의 차례를 기다리는 중이에요.' : '다음 차례를 기다리는 중이에요.'), 'empty'));
    const stop = el('details', undefined, 'sub');
    stop.append(el('summary', '토론을 멈추고 지금 확정하기'), formFor(topic, 'decide', '확정 내용', '확정하고 닫기'));
    write.append(stop);
  } else {
    if (topic.assignees.length >= 2) write.append(startForm(topic));
    write.append(formFor(topic, 'reply', '일반 답변', '답변 남기기'), formFor(topic, 'decide', '결정 내용', '결정하고 닫기'));
  }
  article.append(write, connections(topic));
  return article;
}

// 목록 화면과 글 화면 중 지금 주소(#t=번호)에 맞는 쪽을 그린다.
function renderView() {
  rooms.sync();
  // 사무실(#office)은 단톡방, 탕비실(#tang)은 타임라인을 회의실 목록·글 화면 대신 보여 준다.
  document.body.classList.toggle('in-office', inOffice());
  $('officeview').hidden = !inOffice();
  $('morningview').hidden = !inMorning();
  if (inOffice()) {
    $('listview').hidden = true; $('postview').hidden = true; $('tangview').hidden = true;
    leave(); office.render(); void office.refresh(); return;
  }
  // 아침자료함(#morning): 하루 한 장. 대표님은 보고 보관만 누른다.
  if (inMorning()) {
    $('listview').hidden = true; $('postview').hidden = true; $('tangview').hidden = true;
    setDock(false, null, { backHref: '/admin' }); leave(); morning.render(); void morning.refresh(); return;
  }
  if (inTang()) {
    $('listview').hidden = true; $('postview').hidden = true; $('tangview').hidden = false;
    setDock(false, null, { backHref: '/admin' }); leave(); tang.render(); return;
  }
  $('tangview').hidden = true;
  const id = openId(), topic = id ? loaded.find(t => String(t.id) === id) : null;
  $('listview').hidden = Boolean(topic);
  $('postview').hidden = !topic;
  setDock(Boolean(topic), topic, { backHref: '/admin' });
  if (topic) { $('postview').replaceChildren(post(topic)); return; }
  $('postview').replaceChildren();
  leave();
  if (id && !loading) notice('그 글을 목록에서 찾지 못했어요. 「이전 글 더 보기」로 더 불러올 수 있어요.');
  const list = $('topics');
  if (!loaded.length) list.replaceChildren(el('p', reviewing ? '지금은 얌 차례인 글이 없어요.' : '첫 글을 올려 보세요.', 'empty'));
  else list.replaceChildren(...sections(loaded, 'admin', t => boardRow(t, photos, { viewer: 'admin', book })));
}

async function load(append = false) {
  if (loading) { if (!append) rerun = true; return; }
  loading = true;
  $('more').disabled = true;
  $('refresh').disabled = true;
  const reviewAtStart = reviewing;
  if (!append) notice('');
  try {
    const params = new URLSearchParams();
    if (reviewAtStart) params.set('mine', '1');
    if (append && next) params.set('before', next);
    const data = await api(null, '?' + params);
    if (reviewAtStart !== reviewing) return;
    $('login').hidden = true; $('board').hidden = false; $('dock').hidden = false;
    $('login').reset();
    if (!append) loaded = [];
    loaded.push(...data.topics);
    if (!append) { agentPanel(data.agents); trashPanel(data.trash); renderMembers(data.members); if (!transferReady) transferPanel(); }
    next = data.next_before;
    $('more').hidden = !next;
    loading = false;
    renderView();
    if (!append) void tang.refresh();
  } catch (error) { notice(error.message); }
  finally {
    loading = false; $('more').disabled = false; $('refresh').disabled = false;
    if (rerun) { rerun = false; void load(); }
  }
}
$('login').addEventListener('submit', e => {
  e.preventDefault(); if (loginMode !== 'password') return; sessionStorage.setItem(key, e.currentTarget.elements.key.value); void load();
});
const rooms = roomTabs();
$('rooms').append(rooms.nav);
const tang = createTang({ root: $('tangview'), api: (body, extra = '') => api(body, '?tang=1' + extra), getViewer: () => 'admin', getPhotos: () => photos });
const office = createOffice({ root: $('officeview'), api: (body, extra = '') => api(body, '?office=1' + extra), getViewer: () => 'admin', getPhotos: () => photos });
const morning = createMorning({ root: $('morningview'), api: (body, extra = '') => api(body, '?morning=1' + extra), getViewer: () => 'admin', getPhotos: () => photos });
const chrome = wireChrome({ backHref: '/admin', onWrite: () => {
  if (inTang()) { $('tangview').querySelector('.tw-compose textarea')?.focus(); return; }
  const box = $('composer'); box.open = true; box.scrollIntoView({ behavior: 'smooth', block: 'start' });
} });
addEventListener('hashchange', () => { notice(''); renderView(); scrollTo(0, 0); });
$('refresh').addEventListener('click', () => void load());
$('more').addEventListener('click', () => void load(true));
for (const id of ['all', 'review']) $(id).addEventListener('click', () => {
  reviewing = id === 'review'; $('all').setAttribute('aria-pressed', String(!reviewing)); $('review').setAttribute('aria-pressed', String(reviewing)); void load();
});
$('sample').addEventListener('click', () => {
  const form = $('create');
  form.elements.title.value = 'lit-war · 첫 공격권을 미션 5개로 당겨볼까?';
  form.elements.body.value = '15~20분 플레이에서 첫 공격권을 미션 5개로 앞당기는 안을 검토해 주세요. 학생 중 한 번이라도 공격권을 직접 쓴 비율을 먼저 보고 싶어요.';
  for (const box of form.querySelectorAll('[name=assignee]')) box.checked = true;
});
let lastCreate, createId;
$('create').addEventListener('submit', async e => {
  e.preventDefault();
  const form = e.currentTarget, button = form.querySelector('button.primary');
  if (button.disabled) return;
  const fd = new FormData(form);
  const assignees = fd.getAll('assignee');
  if (!assignees.length) { notice('의견을 받을 비서를 한 명 이상 골라주세요.'); return; }
  const body = { action: 'create', title: fd.get('title'), body: fd.get('body'), assignees };
  const serialized = JSON.stringify(body);
  if (lastCreate !== serialized) createId = imported && importedFingerprint === serialized ? imported.id : crypto.randomUUID();
  lastCreate = serialized;
  button.disabled = true;
  try {
    await api({ ...body, request_id: createId });
    form.reset(); lastCreate = undefined; $('composer').open = false; location.hash = '';
    if (reviewing) $('all').click(); else await load();
  } catch (error) { notice(error.message); }
  finally { button.disabled = false; }
});
if(imported){
  const form=$('create');
  form.elements.title.value=imported.title;
  form.elements.body.value=imported.body;
  // 젬은 연결을 확인한 뒤 얌이 선택할 수 있도록 가져온 안건에서 자동 선택하지 않는다.
  const defaults = AGENTS.filter(a => a !== 'gem');
  for(const box of form.querySelectorAll('[name=assignee]'))box.checked=defaults.includes(box.value);
  importedFingerprint=JSON.stringify({action:'create',title:imported.title,body:imported.body,assignees:defaults});
  $('composer').open=true;
}
ownerLoginMode().then(mode => {
  loginMode = mode;
  if (mode === 'access') { sessionStorage.removeItem(key); void load(); }
  else if (sessionStorage.getItem(key)) void load(); else { $('login').hidden = false; $('dock').hidden = true; }
}).catch(error => { notice(error.message); $('dock').hidden = true; });
