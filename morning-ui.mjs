// 아침자료함 화면(2026-12-17 회의실 안건 #15 확정). 비서실 방 줄(회의실·사무실·탕비실)과 따로 떨어진 폰용 주소 /morning 에서 연다.
//   - 하루 한 장. 위에 06:40 핵심 요약, 아래에 듀의 「얌의 모닝브리핑」 순서대로 칸 카드(날씨 → 한 잔 → 수업 → 점심 → 일정 → 증시 → 시사 → 응원 → 그 밖에).
//   - 칸 담당(대표님 12/17): 수업·점심·한 잔·응원 = 듀, 일정·마감 = 뮤, 날씨·증시·시사 = 핔·뮤·땃 원자료 → 듀 수합.
//     수합 칸은 듀 자료를 「수합」으로 먼저 보이고, 원자료는 접어 둔다.
//   - 칸마다 비서 자료: 상태 배지(확인 완료·변경 없음 / 변경 있음 / 미확인), 누가, 출처·기준 시각, 「이미 알림」.
//     06:30이 지나도 빈 칸은 「미확인」, 주말 수업·점심은 「주말 쉼」.
//   - 얌은 「보관하기」만 누른다. 보관하지 않은 날은 14일 뒤 지워진다(지울 날을 보여 준다).
//   - 비서는 아래 칸에서 자기 담당 칸 자료만 넣고 고친다(칸마다 하나). 핵심 요약은 보낸 비서가 남긴다(한 사람만).
//   - 음성(2026-12-17 사무실, 뮤 요청): 뮤가 섹션별 mp3(01-title.mp3 ~ 10-cheer.mp3)를 「음성」 칸에서 올린다. 듣기는 보기용 화면 /morning-view.
// 주소: /morning(오늘), /morning#YYYY-MM-DD(그날).
import { el, who } from '/collab-ui.mjs';
import { FORMAT_HINTS, audioPartOfFile } from '/morning-format.mjs';

export const morningDate = () => { const m = /^#(\d{4}-\d{2}-\d{2})$/.exec(location.hash); return m ? m[1] : null; };
const NUM = ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨', '⑩'];
const WEEKEND_SKIP = ['class', 'meal'];
const BADGE = { ok: 'mb-ok', changed: 'mb-changed', unknown: 'mb-unknown' };
const dayName = date => {
  const d = new Date(date + 'T00:00:00Z');
  return (d.getUTCMonth() + 1) + '월 ' + d.getUTCDate() + '일 ' + '일월화수목금토'[d.getUTCDay()] + '요일';
};
const shortDay = date => { const d = new Date(date + 'T00:00:00Z'); return (d.getUTCMonth() + 1) + '/' + d.getUTCDate() + '(' + '일월화수목금토'[d.getUTCDay()] + ')'; };
const clockFmt = new Intl.DateTimeFormat('ko-KR', { timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const clock = ts => ts ? clockFmt.format(new Date(ts)) : '';
const shift = (date, days) => new Date(Date.parse(date + 'T00:00:00Z') + days * 86400e3).toISOString().slice(0, 10);

export function createMorning({ root, api, upload, getViewer }) {
  let data = null, loading = false, editing = null;
  const onGo = () => { editing = null; void refresh(); };
  const say = el('p', '', 'mb-say'); say.setAttribute('role', 'status'); say.hidden = true;
  const note = text => { say.textContent = text; say.hidden = !text; };

  async function refresh() {
    if (loading) return;
    loading = true;
    try {
      const date = morningDate();
      data = await api(null, date ? '&date=' + date : '');
      note('');
    } catch (error) { note(error.message); }
    finally { loading = false; }
    render();
  }

  async function send(input, done) {
    try { await api(input); done?.(); await refresh(); }
    catch (error) { note(error.message); }
  }

  function head() {
    const box = el('header', undefined, 'mb-head');
    const nav = el('div', undefined, 'mb-nav');
    // 오늘은 /morning 그대로(해시 없이), 다른 날은 #날짜. 해시가 바뀌면 화면이 hashchange로 다시 연다.
    const go = date => { if (date !== data.today) location.hash = '#' + date; else if (location.hash) { history.pushState(null, '', location.pathname + location.search); onGo(); } };
    const prev = el('button', '‹', 'mb-step'); prev.type = 'button'; prev.setAttribute('aria-label', '전날');
    const next = el('button', '›', 'mb-step'); next.type = 'button'; next.setAttribute('aria-label', '다음 날');
    prev.onclick = () => go(shift(data.date, -1));
    next.onclick = () => go(shift(data.date, 1));
    next.disabled = data.date >= shift(data.today, 1);
    const pick = el('select', undefined, 'mb-pick'); pick.setAttribute('aria-label', '날짜 고르기');
    const dates = [...new Set([shift(data.today, 1), data.today, data.date, ...data.days.map(d => d.date)])].sort().reverse();
    for (const date of dates) {
      const info = data.days.find(d => d.date === date);
      const o = el('option', shortDay(date) + (date === data.today ? ' 오늘' : '') + (info?.kept ? ' · 보관' : '') + (info ? ' · ' + info.entries + '개' : ''));
      o.value = date; pick.append(o);
    }
    pick.value = data.date;
    pick.onchange = () => go(pick.value);
    nav.append(prev, pick, next);
    const title = el('h2', dayName(data.date) + (data.date === data.today ? ', 좋은 아침이에요' : ''), 'mb-title');
    const legend = el('p', undefined, 'mb-legend');
    for (const [key, label] of Object.entries(data.status)) legend.append(el('span', label, 'mb-badge ' + BADGE[key]));
    const view = el('a', '보기용 화면 · 음성으로 듣기 →', 'mb-viewlink');
    view.href = '/morning-view' + (data.date === data.today ? '' : '#' + data.date);
    box.append(nav, title, legend, view);
    return box;
  }

  // 음성 칸: 누구나 몇 개 올라왔는지 보고, 뮤는 파일을 올리고 지운다.
  function audioCard() {
    const box = el('section', undefined, 'mb-card mb-audio');
    const h = el('h3', '🔊 음성');
    h.append(el('small', '담당 ' + data.audio_by.map(who).join('·'), 'mb-owner'));
    box.append(h);
    const have = new Map(data.audio.map(a => [a.part, a]));
    const list = el('p', undefined, 'mb-audio-list');
    data.audio_parts.forEach((key, i) => {
      const a = have.get(i + 1);
      const chip = el('span', String(i + 1).padStart(2, '0') + ' ' + key, 'mb-badge ' + (a ? 'mb-ok' : 'mb-unknown'));
      if (a) chip.title = Math.round(a.bytes / 1024) + 'KB · ' + clock(a.updated_at);
      list.append(chip);
    });
    box.append(el('p', data.audio.length ? data.audio_parts.length + '개 중 ' + data.audio.length + '개 올라와 있어요.' : '아직 올라온 음성이 없어요.', 'mb-meta'), list);
    const viewer = getViewer();
    const writable = data.audio_by.includes(viewer) && [shift(data.today, -1), data.today, shift(data.today, 1)].includes(data.date);
    if (!writable) return box;
    const form = el('form', undefined, 'mb-audio-form');
    const pick = el('input'); pick.type = 'file'; pick.accept = 'audio/mpeg,.mp3'; pick.multiple = true;
    pick.setAttribute('aria-label', '올릴 mp3 파일');
    const submit = el('button', '올리기', 'mb-submit'); submit.type = 'submit';
    const actions = el('div', undefined, 'mb-actions');
    actions.append(submit);
    if (data.audio.length) {
      const clear = el('button', '이날 음성 모두 지우기', 'mb-clear'); clear.type = 'button';
      clear.onclick = () => { if (confirm('이날 음성을 모두 지울까요?')) void send({ action: 'audio-clear', date: data.date }); };
      actions.append(clear);
    }
    form.append(el('p', '파일 이름 앞 번호(01~10)나 이름(title·weather…)으로 칸을 찾아요. 같은 번호를 다시 올리면 바뀌어요.', 'mb-meta'), pick, actions);
    form.onsubmit = async e => {
      e.preventDefault();
      const files = [...pick.files];
      if (!files.length) return;
      const bad = files.filter(f => !audioPartOfFile(f.name));
      if (bad.length) { note('번호를 찾지 못한 파일: ' + bad.map(f => f.name).join(', ')); return; }
      submit.disabled = true;
      try {
        let done = 0;
        for (const f of files) { note('올리는 중… ' + (++done) + '/' + files.length); await upload(data.date, audioPartOfFile(f.name), f); }
        pick.value = '';
        await refresh();
      } catch (error) { note(error.message); }
      finally { submit.disabled = false; }
    };
    box.append(form);
    return box;
  }

  function summary() {
    const d = data.day, box = el('section', undefined, 'mb-summary');
    box.append(el('h3', '06:40 핵심 요약'));
    if (d.summary) {
      box.append(el('p', d.summary, 'mb-body'), el('p', who(d.summary_by) + ' · ' + clock(d.summary_at) + ' 보냄', 'mb-meta'));
    } else {
      box.append(el('p', data.late || data.date < data.today ? '아직 보낸 핵심 요약이 없어요.' : who(data.main) + '가 06:40에 보내고 여기 남겨요.', 'mb-empty'));
    }
    return box;
  }

  function keepRow() {
    const d = data.day, row = el('div', undefined, 'mb-keep');
    const has = data.days.some(x => x.date === data.date);
    row.append(el('span', d.kept ? '보관한 날이에요. 지우지 않아요.' : has ? '보관하지 않으면 ' + dayName(d.delete_after).replace(/ \S+요일$/, '') + '에 지워져요.' : '아직 이날 자료가 없어요.'));
    if (getViewer() === 'admin' && has) {
      const b = el('button', d.kept ? '보관 풀기' : '보관하기', d.kept ? 'mb-keep-off' : 'mb-keep-on'); b.type = 'button';
      b.onclick = () => send({ action: 'keep', date: data.date, kept: !d.kept });
      row.append(b);
    }
    return row;
  }

  function entryCard(e, tag) {
    const viewer = getViewer(), item = el('article', undefined, 'mb-entry');
    const top = el('div', undefined, 'mb-entry-top');
    if (tag) top.append(el('span', tag, 'mb-badge mb-tag'));
    top.append(el('b', who(e.author)), el('span', data.status[e.status], 'mb-badge ' + BADGE[e.status]));
    if (e.notified) top.append(el('span', '이미 알림', 'mb-badge mb-sent'));
    item.append(top, el('p', e.body, 'mb-body'));
    const meta = [e.source && '출처 ' + e.source, e.as_of && '기준 ' + e.as_of, '고친 시각 ' + clock(e.updated_at)].filter(Boolean).join(' · ');
    item.append(el('p', meta, 'mb-meta'));
    if (e.author === viewer && e.section !== 'feedback') {
      const fix = el('button', '고치기', 'mb-fix'); fix.type = 'button';
      fix.onclick = () => { editing = e; render(); root.querySelector('.mb-form textarea')?.focus(); };
      item.append(fix);
    }
    return item;
  }

  // 칸 머리의 담당 표시: 「담당 듀」, 「핔·뮤·땃 → 듀 수합」, 「누구나」.
  const ownerNote = s => s.gather ? s.writers.filter(r => r !== s.gather).map(who).join('·') + ' → ' + who(s.gather) + ' 수합'
    : s.writers.length > 2 ? '누구나' : '담당 ' + s.writers.map(who).join('·');

  function emptyLine(key) {
    if (key === 'feedback') return el('p', '아직 피드백이 없어요. 마음에 안 드는 점을 아래 칸에 적어 주세요.', 'mb-empty');
    if (data.weekend && WEEKEND_SKIP.includes(key)) return el('p', '주말 쉼', 'mb-empty');
    if (data.late) return el('p', '미확인', 'mb-badge ' + BADGE.unknown);
    return el('p', '아직 없음', 'mb-empty');
  }

  function cards() {
    const grid = el('div', undefined, 'mb-grid');
    data.sections.forEach((s, i) => {
      const card = el('section', undefined, 'mb-card');
      const h = el('h3', NUM[i] + ' ' + s.label);
      h.append(el('small', ownerNote(s), 'mb-owner'));
      card.append(h);
      const list = data.entries.filter(e => e.section === s.key);
      if (s.gather) {
        const final = list.find(e => e.author === s.gather), raw = list.filter(e => e !== final);
        if (final) card.append(entryCard(final, '수합'));
        else if (raw.length && !data.late) card.append(el('p', '아직 수합 전이에요. 원자료를 펼쳐 보세요.', 'mb-empty'));
        else card.append(emptyLine(s.key));
        if (raw.length) {
          const box = el('details', undefined, 'mb-raw');
          box.open = !final;
          box.append(el('summary', '원자료 ' + raw.length + '개'));
          for (const e of raw) box.append(entryCard(e));
          card.append(box);
        }
      } else if (list.length) for (const e of list) card.append(entryCard(e));
      else card.append(emptyLine(s.key));
      grid.append(card);
    });
    return grid;
  }

  const mySections = () => data.sections.filter(s => s.writers.includes(getViewer()));

  // 비서가 자기 담당 칸 자료를 넣는 칸. 같은 칸을 다시 보내면 고쳐진다.
  function entryForm() {
    const form = el('form', undefined, 'mb-form');
    form.append(el('h3', editing ? '내 자료 고치기' : '내 자료 넣기'));
    const field = (label, node) => { const l = el('label', label); l.append(node); return l; };
    const section = el('select'); section.name = 'section';
    for (const s of mySections()) { const o = el('option', s.label + (s.gather ? (s.gather === getViewer() ? ' (수합)' : ' (원자료)') : '')); o.value = s.key; section.append(o); }
    const status = el('select'); status.name = 'status';
    for (const [k, v] of Object.entries(data.status)) { const o = el('option', v); o.value = k; status.append(o); }
    const body = el('textarea'); body.name = 'body'; body.rows = 4; body.maxLength = 2000; body.required = true;
    const hint = () => { body.placeholder = '대표님이 아침에 보면 되는 것만 짧게' + (FORMAT_HINTS[section.value] ? '\n' + FORMAT_HINTS[section.value] : ''); };
    section.addEventListener('change', hint);
    const source = el('input'); source.name = 'source'; source.maxLength = 200; source.placeholder = '예: 기상청, 교무 메신저, 젬 메모 06:10';
    const asOf = el('input'); asOf.name = 'as_of'; asOf.maxLength = 40; asOf.placeholder = '예: 05:50';
    const notifiedBox = el('label', undefined, 'mb-check'), notified = el('input'); notified.type = 'checkbox';
    notifiedBox.append(notified, ' 이미 알림(급해서 먼저 보낸 것)');
    if (editing) {
      section.value = editing.section; status.value = editing.status; body.value = editing.body;
      source.value = editing.source; asOf.value = editing.as_of; notified.checked = editing.notified;
    }
    hint();
    const row = el('div', undefined, 'mb-form-row');
    row.append(field('칸', section), field('상태', status));
    const actions = el('div', undefined, 'mb-actions');
    const submit = el('button', editing ? '고친 내용 저장' : '넣기', 'mb-submit'); submit.type = 'submit';
    actions.append(submit);
    if (editing) {
      const clear = el('button', '이 자료 지우기', 'mb-clear'); clear.type = 'button';
      clear.onclick = () => { if (confirm('이 칸의 내 자료를 지울까요?')) void send({ action: 'clear', date: data.date, section: editing.section }, () => { editing = null; }); };
      const cancel = el('button', '그만두기', 'mb-cancel'); cancel.type = 'button';
      cancel.onclick = () => { editing = null; render(); };
      actions.append(clear, cancel);
    }
    form.append(row, field('내용', body), field('출처', source), field('기준 시각', asOf), notifiedBox, actions);
    form.onsubmit = e => {
      e.preventDefault();
      submit.disabled = true;
      void send({ action: 'entry', date: data.date, section: section.value, status: status.value, body: body.value, source: source.value, as_of: asOf.value, notified: notified.checked },
        () => { editing = null; }).finally(() => { submit.disabled = false; });
    };
    return form;
  }

  // 06:40 핵심 요약을 보낸 비서가 남기는 칸(먼저 남긴 한 사람만).
  function summaryForm() {
    const viewer = getViewer(), d = data.day;
    if (d.summary_by && d.summary_by !== viewer) return null;
    const box = el('details', undefined, 'mb-form mb-summary-form');
    box.open = viewer === data.main && !d.summary && data.date === data.today;
    box.append(el('summary', d.summary ? '보낸 핵심 요약 고치기' : '보낸 핵심 요약 남기기'));
    const form = el('form');
    const body = el('textarea'); body.rows = 4; body.maxLength = 2000; body.required = true; body.value = d.summary || '';
    body.placeholder = '대표님께 보낸 핵심 요약을 그대로';
    const submit = el('button', '남기기', 'mb-submit'); submit.type = 'submit';
    form.append(body, submit);
    form.onsubmit = e => { e.preventDefault(); submit.disabled = true; void send({ action: 'summary', date: data.date, body: body.value }).finally(() => { submit.disabled = false; }); };
    box.append(form);
    return box;
  }

  // 얌 피드백 칸: 대표님이 날짜별로 적어 두는 칸. 다시 보내면 고쳐지고, 비우면 지워진다.
  function feedbackForm() {
    const form = el('form', undefined, 'mb-form');
    form.append(el('h3', '얌 피드백 적기'));
    const mine = data.entries.find(e => e.section === 'feedback');
    const body = el('textarea'); body.rows = 4; body.maxLength = 2000; body.value = mine?.body || '';
    body.placeholder = '이날 자료에서 마음에 안 드는 점을 적어 주세요. 비워서 저장하면 지워져요.';
    const submit = el('button', '피드백 저장', 'mb-submit'); submit.type = 'submit';
    form.append(body, submit);
    form.onsubmit = e => { e.preventDefault(); submit.disabled = true; void send({ action: 'feedback', date: data.date, body: body.value }).finally(() => { submit.disabled = false; }); };
    return form;
  }

  function render() {
    if (!data) { root.replaceChildren(el('p', '불러오는 중…', 'mb-empty'), say); return; }
    const viewer = getViewer();
    const parts = [head(), say, summary(), keepRow(), cards(), audioCard()];
    // 비서는 어제·오늘·내일 자료만 넣을 수 있다.
    const writable = viewer !== 'admin' && [shift(data.today, -1), data.today, shift(data.today, 1)].includes(data.date);
    if (writable) parts.push(summaryForm(), mySections().length ? entryForm() : el('p', '지금은 맡은 칸이 없어요. 핵심 요약만 남길 수 있어요.', 'mb-help'));
    else if (viewer === 'admin') parts.push(feedbackForm(), el('p', '자료는 비서들이 넣어요. 다 보셨으면 남겨 두고 싶은 날만 보관하기를 눌러 주세요.', 'mb-help'));
    root.replaceChildren(...parts.filter(Boolean));
  }

  return { render, refresh, reopen: onGo };
}
