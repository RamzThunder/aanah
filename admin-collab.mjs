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
const states = { waiting: '답변 대기', review: '얌 결정 대기', decided: '결정 완료' };
let reviewing = false, next = null, loading = false, rerun = false;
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
const phaseNames = { draft: '초안 작성', review: '교차 검토', synthesis: '권고안 정리', complete: '권고안 준비됨' };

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

function renderRound(topic) {
  const round = topic.round, section = el('section',undefined,'round');
  section.setAttribute('aria-label','토론 진행');
  section.append(el('h3','토론 · '+phaseNames[round.phase]),
    el('p','정리 담당: ' + label(round.lead) + (round.waiting.length ? ' · 현재 차례: '+round.waiting.map(label).join(', ') : ''),'meta'));
  for (const phase of ['draft','review']) {
    const entries = round.entries.filter(e=>e.phase===phase);
    if (!entries.length) continue;
    const group = el('div');
    group.append(el('h4',phaseNames[phase]));
    for (const e of entries) {
      const row = el('div',undefined,'reply');
      row.append(el('p',label(e.author)+(e.peer ? ' → '+label(e.peer) : ''),'meta'),el('p',e.body,'body'));
      group.append(row);
    }
    section.append(group);
  }
  if (round.final_text) {
    const result = el('div',undefined,'reply decision');
    result.append(el('h4','정리된 권고안'));
    for (const [key,name] of Object.entries({recommendation:'권고안',reasons:'고른 이유',tests:'확인할 테스트',open_question:'얌이 결정할 점'})) {
      const value = round.final_text[key];
      if (value) result.append(el('p',name,'meta'),el('p',value,'body'));
    }
    section.append(result);
  }
  return section;
}


function connections(topic) {
  const details = el('details',undefined,'round');
  details.append(el('summary','비서 연결 관리'),el('p','이 안건에만 접근하는 30분짜리 일회용 링크예요. 해당 비서에게만 전달해주세요.','meta'));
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
  const status = topic.round && !topic.decision ? phaseNames[topic.round.phase] : states[topic.status];
  const wait = topic.status === 'waiting' ? ' · ' + topic.waiting.map(label).join(', ') + ' 답변 대기 중' : '';
  article.append(el('h2', topic.title), el('p', status + ' · ' + label(topic.author) + ' · ' + when(topic.created_at) + wait, 'meta'));
  const thread = el('details', undefined, 'thread');
  thread.open = open;
  thread.append(el('summary', '안건·답변 ' + topic.replies.length + '개'), el('p', topic.body, 'body'),
    el('p', '의견 요청: ' + topic.assignees.map(label).join(', '), 'meta'));
  for (const reply of topic.replies) {
    const block = el('div', undefined, 'reply');
    block.append(el('p', label(reply.author) + ' · ' + when(reply.created_at), 'meta'), el('p', reply.body, 'body'));
    thread.append(block);
  }
  if (topic.round) thread.append(renderRound(topic));
  if (topic.decision) {
    const block = el('div', undefined, 'reply decision');
    block.append(el('p', '얌의 결정 · ' + when(topic.decided_at), 'meta'), el('p', topic.decision, 'body'));
    thread.append(block);
  } else if (topic.round?.phase === 'complete') {
    thread.append(formFor(topic, 'decide', '결정 내용', '결정하고 닫기'));
  } else if (!topic.round) {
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
    const list = $('topics'), open = new Set([...list.querySelectorAll('details[open]')].map(d => d.parentElement.id));
    if (!append) list.replaceChildren();
    if (!data.topics.length && !append) list.append(el('p', reviewAtStart ? '아직 결정할 안건이 없어요.' : '첫 안건을 올려보세요.', 'panel'));
    for (const topic of data.topics) list.append(card(topic, open.has('topic-' + topic.id) || Boolean(pendingTtatHash)));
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
