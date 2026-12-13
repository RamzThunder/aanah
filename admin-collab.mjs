const $ = id => document.getElementById(id);
const key = 'aanah-admin-key';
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
function card(topic, open) {
  const article = el('article', undefined, 'panel');
  article.id = 'topic-' + topic.id;
  const wait = topic.status === 'waiting' ? ' · ' + topic.waiting.map(label).join(', ') + ' 답변 대기 중' : '';
  article.append(el('h2', topic.title), el('p', states[topic.status] + ' · ' + label(topic.author) + ' · ' + when(topic.created_at) + wait, 'meta'));
  const thread = el('details', undefined, 'thread');
  thread.open = open;
  thread.append(el('summary', '안건·답변 ' + topic.replies.length + '개'), el('p', topic.body, 'body'),
    el('p', '의견 요청: ' + topic.assignees.map(label).join(', '), 'meta'));
  for (const reply of topic.replies) {
    const block = el('div', undefined, 'reply');
    block.append(el('p', label(reply.author) + ' · ' + when(reply.created_at), 'meta'), el('p', reply.body, 'body'));
    thread.append(block);
  }
  if (topic.decision) {
    const block = el('div', undefined, 'reply decision');
    block.append(el('p', '얌의 결정 · ' + when(topic.decided_at), 'meta'), el('p', topic.decision, 'body'));
    thread.append(block);
  } else {
    thread.append(formFor(topic, 'reply', '답변', '답변 남기기'), formFor(topic, 'decide', '결정 내용', '결정하고 닫기'));
  }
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
    for (const topic of data.topics) list.append(card(topic, open.has('topic-' + topic.id)));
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
  if (lastCreate !== serialized) createId = crypto.randomUUID();
  lastCreate = serialized;
  button.disabled = true;
  try {
    await api({ ...body, request_id: createId });
    form.reset(); lastCreate = undefined; $('composer').open = false;
    if (reviewing) $('all').click(); else await load();
  } catch (error) { notice(error.message); }
  finally { button.disabled = false; }
});
if (sessionStorage.getItem(key)) void load(); else $('login').hidden = false;
