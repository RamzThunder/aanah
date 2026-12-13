import { tag, sections, foldedBody, memberCards } from '/collab-ui.mjs';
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

const labels = { admin: '얌', du: '듀', mu: '뮤', ttat: '땃' };
const states = { waiting: '답변 대기', review: '얌 차례', decided: '확정됨' };
let reviewing = false, next = null, loading = false, rerun = false, loaded = [];
const label = who => labels[who] || '비서';
const when = timestamp => new Date(timestamp).toLocaleString('ko-KR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'Asia/Seoul' });
const notice = value => { $('notice').textContent = value; };

async function api(body, params = '') {
  const token = sessionStorage.getItem(key);
  const res = await fetch('/api/admin/collab' + params, {
    method: body ? 'POST' : 'GET',
    headers: { authorization: 'Bearer ' + (token || ''), ...(body && { 'content-type': 'application/json' }) },
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) {
    sessionStorage.removeItem(key);
    $('board').hidden = true;
    $('refresh').hidden = true;
    $('login').hidden = false;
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
const phaseNames = { draft: '초안 작성', review: '교차 검토', synthesis: '권고안 정리', complete: '얌 답 기다림' };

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

function roundEntries(round, section) {
  for (const phase of ['draft','review']) {
    const entries = round.entries.filter(e=>e.phase===phase);
    if (!entries.length) continue;
    const group = el('div');
    group.append(el('h4',phaseNames[phase]));
    for (const e of entries) {
      const row = el('div',undefined,'reply');
      row.append(tag(e.phase,e.author,e.peer),el('p',e.body,'body'));
      group.append(row);
    }
    section.append(group);
  }
  if (round.final_text) {
    const result = el('div',undefined,'reply decision');
    result.append(el('h4','정리된 권고안'),tag('synthesis',round.final_text.author));
    for (const [key,name] of Object.entries({recommendation:'권고안',reasons:'고른 이유',tests:'확인할 테스트',question:'얌에게 묻는 질문'})) {
      const value = round.final_text[key];
      if (value) result.append(el('p',name,'meta'),el('p',value,'body'));
    }
    section.append(result);
  }
  if (round.answer) {
    const answer = el('div',undefined,'reply answer');
    answer.append(tag('answer','admin',null,'· 얌의 답 · '+when(round.answer.created_at)),el('p',round.answer.body,'body'));
    section.append(answer);
  }
}

// 라운드마다 접을 수 있게 보여 준다. 지난 라운드는 접어 두고 지금 라운드만 펼친다.
function renderRound(topic) {
  const loop = topic.round, wrap = el('div');
  const rounds = loop.rounds || [{ round_no:1, entries:loop.entries, final_text:loop.final_text, answer:null }];
  for (const r of rounds) {
    const current = r.round_no === loop.round_no && !topic.decision;
    const section = el('details',undefined,'round');
    section.open = current;
    section.setAttribute('aria-label',r.round_no+'라운드');
    section.append(el('summary',r.round_no+'라운드'+(current ? ' · '+phaseNames[loop.phase] : ' · 끝남')));
    if (current) section.append(el('p','정리 담당: ' + label(loop.lead) + (loop.waiting.length ? ' · 현재 차례: '+loop.waiting.map(label).join(', ') : ''),'meta'));
    roundEntries(r, section);
    wrap.append(section);
  }
  return wrap;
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


// 멤버 카드 4장. 얌은 모든 카드를 고칠 수 있다.
function renderMembers(members) {
  if (!members) return;
  $('members').replaceChildren(memberCards(members, {
    editable: () => true,
    save: async input => { const data = await api({ action:'profile', ...input }); renderMembers(data.members); },
  }));
}

function agentPanel(agents) {
  const panel = $('agents');
  panel.replaceChildren(el('h2','비서 연결 (한 번만 하면 돼요)'),
    el('p','비서마다 연결 링크를 한 번 열어 두면, 그 브라우저가 앞으로 참가하는 모든 안건에 계속 들어와요. 쓸 때마다 다시 1년으로 늘어나서, 쓰는 동안은 끊기지 않아요. 링크는 24시간 안에 한 번만 쓸 수 있어요.','meta'),
    el('p','브라우저가 없는 정기 확인은 /api/collab-turns?for=du 처럼 열어서 누구 차례인지 볼 수 있어요(제목·내용은 안 보여요).','meta'));
  const list = el('div',undefined,'agents');
  for (const role of ['du','mu','ttat']) {
    const info = agents?.[role] || { sessions:0, last_seen:null };
    const row = el('div',undefined,'agent-row'), result = el('div',undefined,'connection-result');
    result.setAttribute('aria-live','polite');
    const make = el('button', info.sessions ? '링크 새로 만들기' : '연결 링크 만들기');
    const cut = el('button','연결 끊기');
    row.append(el('strong',label(role)), el('span', info.sessions ? '연결됨 · 마지막 접속 ' + (info.last_seen ? when(info.last_seen) : '없음') : '아직 연결 안 됨','meta'), make);
    if (info.sessions) row.append(cut);
    row.append(result);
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
        result.replaceChildren(field, copy);
      } catch (error) { result.textContent = error.message; }
      finally { make.disabled = false; }
    };
    cut.onclick = async () => {
      if (!confirm(label(role)+'의 고정 연결을 모두 끊을까요? 다시 쓰려면 새 링크를 열어야 해요.')) return;
      cut.disabled = true;
      try { await api({ action:'agent-revoke', role }); await load(); }
      catch (error) { result.textContent = error.message; cut.disabled = false; }
    };
    list.append(row);
  }
  panel.append(list);
}

function connections(topic) {
  const details = el('details',undefined,'round');
  details.append(el('summary','이 안건만 연결 (예전 방식)'),el('p','보통은 위의 「비서 연결」을 한 번만 하면 돼요. 이건 이 안건에만 접근하는 30분짜리 일회용 링크예요.','meta'));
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


function card(topic, open) {
  const article = el('article', undefined, 'panel');
  article.id = 'topic-' + topic.id;
  const status = topic.round && !topic.decision ? topic.round.round_no + '라운드 · ' + phaseNames[topic.round.phase] : states[topic.status];
  const wait = topic.status === 'waiting' ? ' · ' + topic.waiting.map(label).join(', ') + ' 답변 대기 중' : '';
  article.append(el('h3', topic.title), el('p', status + ' · ' + label(topic.author) + ' · ' + when(topic.created_at) + wait, 'meta'), foldedBody(topic.body));
  const thread = el('details', undefined, 'thread');
  thread.open = open;
  thread.append(el('summary', '토론 보기' + (topic.replies.length ? ' · 답변 ' + topic.replies.length + '개' : '')),
    el('p', '참가: ' + topic.assignees.map(label).join(', '), 'meta'));
  for (const reply of topic.replies) {
    const block = el('div', undefined, 'reply');
    block.append(tag('reply', reply.author, null, '· ' + when(reply.created_at)), el('p', reply.body, 'body'));
    thread.append(block);
  }
  if (topic.round) thread.append(renderRound(topic));
  if (topic.decision) {
    const block = el('div', undefined, 'reply decision');
    block.append(tag('answer', 'admin', null, '· 얌의 확정 · ' + when(topic.decided_at)), el('p', topic.decision, 'body'));
    thread.append(block);
  } else if (topic.round?.phase === 'complete') {
    thread.append(answerForm(topic));
  } else if (topic.round) {
    const stop = el('details', undefined, 'round');
    stop.append(el('summary', '토론을 멈추고 지금 확정하기'), formFor(topic, 'decide', '확정 내용', '확정하고 닫기'));
    thread.append(stop);
  } else {
    if (topic.assignees.length >= 2) thread.append(startForm(topic));
    thread.append(formFor(topic, 'reply', '일반 답변', '답변 남기기'), formFor(topic, 'decide', '결정 내용', '결정하고 닫기'));
  }
  thread.append(connections(topic));
  article.append(thread);
  return article;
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
    $('login').hidden = true; $('board').hidden = false; $('refresh').hidden = false;
    $('login').reset();
    const list = $('topics'), open = new Set([...list.querySelectorAll('details.thread[open]')].map(d => d.parentElement.id));
    if (!append) loaded = [];
    loaded.push(...data.topics);
    if (!append) { agentPanel(data.agents); renderMembers(data.members); }
    if (!loaded.length) list.replaceChildren(el('p', reviewAtStart ? '지금은 얌 차례인 안건이 없어요.' : '첫 안건을 올려보세요.', 'panel'));
    else list.replaceChildren(...sections(loaded, 'admin', (topic, mine) => card(topic, mine || open.has('topic-' + topic.id) || Boolean(pendingTtatHash))));
    next = data.next_before;
    $('more').hidden = !next;
  } catch (error) { notice(error.message); }
  finally {
    loading = false; $('more').disabled = false; $('refresh').disabled = false;
    if (rerun) { rerun = false; void load(); }
  }
}
$('login').addEventListener('submit', e => {
  e.preventDefault(); sessionStorage.setItem(key, e.currentTarget.elements.key.value); void load();
});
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
    form.reset(); lastCreate = undefined; $('composer').open = false;
    if (reviewing) $('all').click(); else await load();
  } catch (error) { notice(error.message); }
  finally { button.disabled = false; }
});
if(imported){
  const form=$('create');
  form.elements.title.value=imported.title;
  form.elements.body.value=imported.body;
  for(const box of form.querySelectorAll('[name=assignee]'))box.checked=true;
  importedFingerprint=JSON.stringify({action:'create',title:imported.title,body:imported.body,assignees:['du','mu','ttat']});
  $('composer').open=true;
}
if (sessionStorage.getItem(key)) void load(); else $('login').hidden = false;
