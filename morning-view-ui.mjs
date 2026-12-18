// 아침자료함 보기용 화면(/morning-view, 2026-12-17 사무실 뮤 스펙 → 듀 구현).
//   - 대표님 계정으로 /morning을 열면 이 화면으로 온다(자료함은 /morning?raw, 화면 위 「자료함」 링크).
//   - 원자료 화면(/morning)과 따로. 연한 파란 바탕에 흰 카드 한 줄로, 담당·상태·출처 같은 작업 메타는 빼고 내용만.
//   - 순서: 머리(날짜 제목 + 한 줄 요약) → 날씨 → 하루를 여는 한 잔 → 오늘 수업 → 점심 → 일정 → 앞으로 7일 → 증시 → 시사 → 맺음 응원.
//   - 음성: 뮤가 올린 섹션별 mp3(01-title ~ 10-cheer)를 위쪽 고정 재생바로 이어 듣는다(듣기·일시정지·멈춤·속도·진행 바).
//     재생 중인 섹션 칸이 파랗게 바뀌고, 칸 위쪽이 재생바 아래 12px에 오도록 스크롤한다(재생바 높이는 그때그때 잰다).
//   - PiP 자리: 유튜브를 PiP로 같이 볼 때 위쪽을 비워 두는 토글(기본 꺼짐, 폰 200px·넓은 화면 240px). 이 브라우저에만 기억한다.
import { el } from '/collab-ui.mjs';
import { AUDIO_PARTS, classView, contentLines, drinkView, isEmptySchedule, leadLine, mealView, newsView, schedView, scrollTarget, stockView, viewEntries, weatherView, weekView } from '/morning-format.mjs';
const lines = contentLines; // 보기용에는 출처·기준·서명 같은 작업 메타 줄을 뺀 내용만

const dayName = date => { const d = new Date(date + 'T00:00:00Z'); return (d.getUTCMonth() + 1) + '월 ' + d.getUTCDate() + '일 ' + '일월화수목금토'[d.getUTCDay()] + '요일'; };
const shortDate = date => { const d = new Date(date + 'T00:00:00Z'); return (d.getUTCMonth() + 1) + '/' + d.getUTCDate(); };
const shift = (date, days) => new Date(Date.parse(date + 'T00:00:00Z') + days * 86400e3).toISOString().slice(0, 10);
const mmss = s => { s = Math.max(0, Math.floor(s || 0)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
const RATES = [1, 1.25, 1.5, 0.8];
const PIP_KEY = 'aanah-morning-pip', RATE_KEY = 'aanah-morning-rate';
export const viewDate = () => { const m = /^#(\d{4}-\d{2}-\d{2})$/.exec(location.hash); return m ? m[1] : null; };

export function createMorningView({ root, player, api, audio }) {
  let data = null, loading = false;
  const say = el('p', '', 'mv-say'); say.setAttribute('role', 'status'); say.hidden = true;
  const note = text => { say.textContent = text; say.hidden = !text; };

  // ── 카드 ────────────────────────────────────────────
  const card = (part, title, cls = '') => {
    const box = el('section', undefined, 'mv-card' + (cls ? ' ' + cls : ''));
    if (part) box.dataset.part = part;
    if (title) box.append(el('h2', title, 'mv-h'));
    return box;
  };
  const empty = text => el('p', text, 'mv-empty');
  const textOf = key => viewEntries(data, key).map(e => e.body).join('\n');
  const notesInto = (box, notes) => { for (const n of notes) box.append(el('p', n, 'mv-note')); };

  function header() {
    const box = el('header', undefined, 'mv-head');
    box.dataset.part = 'title';
    const nav = el('nav', undefined, 'mv-nav');
    // 오늘은 해시 없이, 다른 날은 #날짜. 해시가 바뀌면 화면이 hashchange로 다시 연다.
    const go = date => { if (date !== data.today) location.hash = '#' + date; else if (location.hash) { history.pushState(null, '', location.pathname); void reopen(); } };
    const prev = el('button', '‹ ' + shortDate(shift(data.date, -1)), 'mv-step'); prev.type = 'button';
    const next = el('button', shortDate(shift(data.date, 1)) + ' ›', 'mv-step'); next.type = 'button';
    prev.onclick = () => go(shift(data.date, -1));
    next.onclick = () => go(shift(data.date, 1));
    next.disabled = data.date >= shift(data.today, 1);
    const raw = el('a', '자료함', 'mv-rawlink'); raw.href = '/morning?raw' + (data.date === data.today ? '' : '#' + data.date);
    nav.append(prev, raw, next);
    box.append(nav, el('h1', dayName(data.date) + ', 좋은 아침이에요', 'mv-title'));
    const line = leadLine(data.day.summary);
    box.append(el('p', line || (data.date < data.today || data.late ? '한 줄 요약이 없어요.' : '한 줄 요약은 06:40에 올라와요.'), line ? 'mv-lead' : 'mv-lead mv-empty'));
    return box;
  }

  function weather() {
    const box = card('weather', '날씨'), v = weatherView(textOf('weather'));
    if (!v.temp && !v.state.length && !v.wear.length) return box.append(empty('아직 없어요')), box;
    if (v.temp) box.append(el('p', v.temp, 'mv-big'));
    if (v.state.length) box.append(el('p', v.state.join(' '), 'mv-sub'));
    for (const l of v.wear) {
      const p = el('p', undefined, 'mv-wear');
      p.append(el('b', '옷차림', 'mv-tag mv-wear-tag'), ' ', l);
      box.append(p);
    }
    return box;
  }


  function drink() {
    const box = card('drink', '하루를 여는 한 잔'), v = drinkView(textOf('drink'));
    if (!v.name && !v.more.length && !v.probiotic.length) return box.append(empty('아직 없어요')), box;
    if (v.name) box.append(el('p', v.name, 'mv-big mv-tea'));
    for (const l of v.more) box.append(el('p', l, v.name ? 'mv-line' : 'mv-sub'));
    for (const l of v.probiotic) {
      const p = el('p', undefined, 'mv-pro');
      p.append(el('b', '유산균', 'mv-pill'), ' ', l);
      box.append(p);
    }
    return box;
  }


  function table(rows, cls, head) {
    const list = el('div', undefined, 'mv-rows ' + cls);
    if (head) { const row = el('div', undefined, 'mv-row mv-thead'); head.forEach(h => row.append(el('span', h))); list.append(row); }
    for (const r of rows) {
      const row = el('div', undefined, 'mv-row');
      r.forEach((c, i) => row.append(el('span', c, i === 0 ? 'mv-k' : 'mv-v')));
      list.append(row);
    }
    return list;
  }


  function classes() {
    const box = card('class', '오늘 수업'), text = textOf('class');
    if (!lines(text).length) return box.append(empty(data.weekend ? '주말 쉼' : '아직 없어요')), box;
    const { rows, notes } = classView(text);
    if (rows.length) {
      const wide = Math.max(...rows.map(r => r.length));
      box.append(table(rows.map(r => [...r, ...Array(wide - r.length).fill('')]), 'mv-class mv-cols-' + wide, wide >= 4 ? ['교시', '시각', '과목', '반'].slice(0, wide) : ['교시', '시각', '반·할 일'].slice(0, wide)));
    }
    notesInto(box, notes);
    return box;
  }


  function meal() {
    const box = card('meal', '점심'), v = mealView(textOf('meal'));
    if (!v.menu && !v.kcal && !v.notes.length) return box.append(empty(data.weekend ? '주말 쉼' : '아직 없어요')), box;
    if (v.menu) box.append(el('p', v.menu, 'mv-para mv-menu'));
    if (v.kcal) box.append(el('p', v.kcal, 'mv-kcal'));
    notesInto(box, v.notes);
    return box;
  }


  function sched() {
    const box = card('sched', '일정'), text = textOf('sched');
    if (isEmptySchedule(text)) return box.append(empty(viewEntries(data, 'sched').length ? '오늘 일정은 비어 있어요.' : '아직 없어요')), box;
    const { rows, notes } = schedView(text);
    if (rows.length) box.append(table(rows, 'mv-sched'));
    notesInto(box, notes);
    return box;
  }


  function week() {
    const box = card('week', '앞으로 7일'), list0 = weekView(textOf('week'), data.date);
    if (!list0.length) return box.append(empty('아직 없어요')), box;
    const list = el('div', undefined, 'mv-rows mv-week');
    for (const w of list0) {
      const row = el('div', undefined, 'mv-row');
      row.append(el('span', w.date, 'mv-k'));
      const v = el('span', undefined, 'mv-v');
      if (w.deadline) v.append(el('b', '마감', 'mv-tag mv-deadline'), ' ');
      v.append(w.text);
      if (w.dday) v.append(' ', el('b', w.dday, 'mv-tag mv-dday'));
      row.append(v);
      list.append(row);
    }
    box.append(list);
    return box;
  }


  function stock() {
    const entry = viewEntries(data, 'stock')[0];
    const asOf = entry?.as_of ? ' · ' + entry.as_of + ' 기준' : '';
    const box = card('stock', '증시' + asOf + ' · 참고용'), v = stockView(textOf('stock'));
    if (!v.tiles.length && !v.notes.length) return box.append(empty('아직 없어요')), box;
    if (v.tiles.length) {
      const grid = el('div', undefined, 'mv-tiles');
      for (const t of v.tiles) {
        const tile = el('div', undefined, 'mv-tile');
        tile.append(el('span', t.name, 'mv-tile-name'), el('span', t.value || t.change, 'mv-tile-value'));
        if (t.change && t.value) tile.append(el('span', t.change, 'mv-chg mv-' + t.dir));
        else if (t.change) tile.lastChild.classList.add('mv-txt-' + t.dir);
        grid.append(tile);
      }
      box.append(grid);
    }
    if (v.more.length) {
      const more = el('p', undefined, 'mv-more');
      v.more.forEach((t, i) => { if (i) more.append(' · '); more.append(t.name + ' ' + (t.value ? t.value + ' ' : ''), el('b', t.change, 'mv-chg mv-' + t.dir)); });
      box.append(more);
    }
    const [reading, ...rest] = v.notes;
    if (reading) box.append(el('p', reading, 'mv-reading'));
    notesInto(box, rest);
    return box;
  }


  function news() {
    const box = card('news', '시사'), v = newsView(textOf('news'));
    if (!v.items.length && !v.notes.length) return box.append(empty('아직 없어요')), box;
    if (v.items.length) box.append(table(v.items.map(i => [i.kind, i.text]), 'mv-news'));
    for (const n of v.notes) box.append(el('p', n, 'mv-para'));
    return box;
  }


  function cheer() {
    const box = card('cheer', '', 'mv-cheer'), all = lines(textOf('cheer'));
    box.append(all.length ? el('p', all.join('\n'), 'mv-cheer-text') : empty('응원은 아침에 올라와요.'));
    return box;
  }

  function etc() {
    const list = viewEntries(data, 'etc');
    if (!list.length) return null;
    const box = card('', '그 밖에');
    for (const e of list) for (const l of lines(e.body)) box.append(el('p', l, 'mv-line'));
    return box;
  }

  // 얌 피드백: 대표님이 날짜별로 적어 두는 칸(보기용이 메인이라 여기서 바로 적는다).
  function feedback() {
    const box = card('', '얌 피드백');
    const mine = data.entries.find(e => e.section === 'feedback');
    if (data.viewer !== 'admin') {
      if (!mine) return null;
      for (const l of lines(mine.body)) box.append(el('p', l, 'mv-line'));
      return box;
    }
    const form = el('form', undefined, 'mv-feedback');
    const body = el('textarea'); body.rows = 4; body.maxLength = 2000; body.value = mine?.body || '';
    body.placeholder = '이날 자료에서 마음에 안 드는 점을 적어 주세요. 비워서 저장하면 지워져요.';
    body.setAttribute('aria-label', '얌 피드백');
    const submit = el('button', '피드백 저장', 'mv-btn'); submit.type = 'submit';
    form.append(body, submit);
    form.onsubmit = async e => {
      e.preventDefault(); submit.disabled = true;
      try { await api({ action: 'feedback', date: data.date, body: body.value }); await refresh(); }
      catch (error) { note(error.message); }
      finally { submit.disabled = false; }
    };
    box.append(form);
    return box;
  }

  function render() {
    if (!data) { root.replaceChildren(el('p', '불러오는 중…', 'mv-empty'), say); return; }
    root.replaceChildren(...[header(), say, weather(), drink(), classes(), meal(), sched(), week(), stock(), news(), cheer(), etc(), feedback()].filter(Boolean));
    if (current) mark(current, false);
    paintPlayer();
  }

  async function refresh() {
    if (loading) return;
    loading = true;
    try {
      const date = viewDate();
      const next = await api(null, date ? '&date=' + date : '');
      // 날짜가 바뀌었거나 음성이 새로 올라왔으면 재생 목록을 새로 만든다.
      const sig = d => d.date + ':' + d.audio.map(a => a.part + '@' + a.updated_at).join(',');
      if (!data || sig(data) !== sig(next)) resetTracks();
      data = next;
      note('');
    } catch (error) { note(error.message); }
    finally { loading = false; }
    render();
  }

  // ── 재생바 ──────────────────────────────────────────
  const sound = new Audio();
  sound.preload = 'auto';
  let tracks = null, index = 0, current = null, busy = false, rate = Number(localStorage.getItem(RATE_KEY)) || 1, preparing = null;
  if (!RATES.includes(rate)) rate = 1;
  const btn = (text, label) => { const b = el('button', text, 'mv-btn'); b.type = 'button'; b.setAttribute('aria-label', label); return b; };
  const playBtn = btn('▶ 듣기', '듣기'), pauseBtn = btn('❚❚', '일시정지'), stopBtn = btn('■', '멈춤'), rateBtn = btn('1×', '속도');
  const bar = el('input', undefined, 'mv-progress'); bar.type = 'range'; bar.min = 0; bar.max = 1000; bar.value = 0; bar.setAttribute('aria-label', '진행');
  const time = el('span', '0:00', 'mv-time');
  const pipBox = el('label', undefined, 'mv-pip'), pip = el('input'); pip.type = 'checkbox';
  pipBox.append(pip, el('span', 'PiP 자리'));
  const controls = el('div', undefined, 'mv-controls'), track = el('div', undefined, 'mv-track');
  controls.append(playBtn, pauseBtn, stopBtn, rateBtn, pipBox);
  track.append(bar, time);
  player.replaceChildren(controls, track);

  // 재생바 높이를 재서 본문 위 여백(--player-h)으로. 고정값을 쓰지 않는다.
  const measure = () => document.documentElement.style.setProperty('--player-h', Math.ceil(player.getBoundingClientRect().height) + 'px');
  new ResizeObserver(measure).observe(player);
  const setPip = on => { document.body.classList.toggle('mv-pip-on', on); pip.checked = on; localStorage.setItem(PIP_KEY, on ? '1' : '0'); measure(); };
  setPip(localStorage.getItem(PIP_KEY) === '1');
  pip.onchange = () => setPip(pip.checked);

  const total = () => (tracks || []).reduce((s, t) => s + t.duration, 0);
  const before = i => (tracks || []).slice(0, i).reduce((s, t) => s + t.duration, 0);

  function resetTracks() {
    sound.pause(); sound.removeAttribute('src');
    for (const t of tracks || []) URL.revokeObjectURL(t.url);
    tracks = null; index = 0; preparing = null; unmark();
  }

  // 그날 음성을 모두 받아 길이를 잰다(하루 10개, 다 합쳐 2분 남짓).
  async function prepare() {
    if (tracks) return tracks;
    if (preparing) return preparing;
    const date = data.date, list = [...data.audio].sort((a, b) => a.part - b.part);
    preparing = (async () => {
      const out = await Promise.all(list.map(async a => {
        const blob = await audio(date, a.part), url = URL.createObjectURL(blob);
        const duration = await new Promise(resolve => {
          const probe = new Audio(); probe.preload = 'metadata';
          const done = () => resolve(Number.isFinite(probe.duration) && probe.duration > 0 ? probe.duration : a.bytes * 8 / 128000);
          probe.onloadedmetadata = done; probe.onerror = done; setTimeout(done, 4000);
          probe.src = url;
        });
        return { part: a.part, key: AUDIO_PARTS[a.part - 1], url, duration };
      }));
      if (data?.date !== date) { out.forEach(t => URL.revokeObjectURL(t.url)); return null; }
      tracks = out;
      return out;
    })();
    try { return await preparing; } finally { preparing = null; }
  }

  function unmark() {
    current = null;
    for (const n of root.querySelectorAll('.mv-on')) n.classList.remove('mv-on');
  }
  // 지금 섹션 칸을 파랗게, 칸 위쪽이 재생바 아래 12px에 오도록 스크롤.
  function mark(key, scroll = true) {
    current = key;
    for (const n of root.querySelectorAll('.mv-on')) n.classList.remove('mv-on');
    const node = root.querySelector('[data-part="' + key + '"]');
    if (!node) return;
    node.classList.add('mv-on');
    if (!scroll) return;
    const top = key === 'title' ? 0 : scrollTarget(node.getBoundingClientRect().top, scrollY, player.getBoundingClientRect().bottom);
    scrollTo({ top, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }

  function load(i, at = 0) {
    index = i;
    const t = tracks[i];
    if (sound.src !== t.url) sound.src = t.url;
    sound.playbackRate = rate;
    try { sound.currentTime = at; } catch {}
    mark(t.key);
    paintPlayer();
  }

  async function play() {
    if (!data?.audio.length) return;
    if (!tracks) {
      busy = true; paintPlayer();
      try { await prepare(); } catch (error) { note(error.message); }
      busy = false;
      if (!tracks?.length) { paintPlayer(); return; }
    }
    if (!sound.src || sound.ended) load(index);
    else if (current !== tracks[index].key) mark(tracks[index].key);
    sound.playbackRate = rate;
    try { await sound.play(); } catch (error) { note('재생하지 못했어요. 다시 눌러 주세요.'); }
    paintPlayer();
  }

  function pause() { sound.pause(); paintPlayer(); }
  function stop() {
    sound.pause();
    if (tracks?.length) { index = 0; sound.src = tracks[0].url; try { sound.currentTime = 0; } catch {} }
    unmark(); bar.value = 0; time.textContent = '0:00' + (tracks ? ' / ' + mmss(total()) : '');
    paintPlayer();
  }

  sound.onended = () => {
    if (tracks && index + 1 < tracks.length) { load(index + 1); void sound.play(); }
    else stop();
  };
  sound.ontimeupdate = () => {
    if (!tracks?.length || bar.matches(':active')) return;
    const now = before(index) + sound.currentTime, all = total();
    bar.value = all ? Math.round(now / all * 1000) : 0;
    time.textContent = mmss(now) + ' / ' + mmss(all);
  };
  sound.onplay = sound.onpause = () => paintPlayer();

  // 진행 바를 끌면 그 시각이 든 섹션으로 옮긴다.
  bar.oninput = async () => {
    if (!tracks) { await prepare(); if (!tracks?.length) return; }
    const want = bar.value / 1000 * total();
    let i = 0;
    while (i + 1 < tracks.length && before(i + 1) <= want) i++;
    const playing = !sound.paused;
    load(i, want - before(i));
    if (playing) void sound.play();
    time.textContent = mmss(want) + ' / ' + mmss(total());
  };

  playBtn.onclick = () => void play();
  pauseBtn.onclick = pause;
  stopBtn.onclick = stop;
  rateBtn.onclick = () => {
    rate = RATES[(RATES.indexOf(rate) + 1) % RATES.length];
    sound.playbackRate = rate; localStorage.setItem(RATE_KEY, String(rate)); paintPlayer();
  };

  if ('mediaSession' in navigator) {
    for (const [action, run] of [['play', play], ['pause', pause], ['stop', stop],
      ['nexttrack', () => { if (tracks && index + 1 < tracks.length) { load(index + 1); void sound.play(); } }],
      ['previoustrack', () => { if (tracks) { load(Math.max(0, sound.currentTime > 3 ? index : index - 1)); void sound.play(); } }]]) {
      try { navigator.mediaSession.setActionHandler(action, () => void run()); } catch {}
    }
  }

  function paintPlayer() {
    const has = Boolean(data?.audio.length), playing = !sound.paused && !sound.ended;
    player.classList.toggle('mv-playing', playing);
    playBtn.textContent = busy ? '불러오는 중…' : has ? (playing ? '▶ 듣는 중' : '▶ 듣기') : '음성 없음';
    playBtn.disabled = busy || !has || playing;
    pauseBtn.disabled = !playing;
    stopBtn.disabled = !has || (!playing && !current);
    bar.disabled = !has;
    rateBtn.textContent = rate + '×';
    if (!has) time.textContent = data ? (data.date < data.today ? '이날 음성이 없어요' : '음성은 아침에 올라와요') : '';
    else if (!tracks) time.textContent = data.audio.length + '개 섹션';
    if (has && 'mediaSession' in navigator && typeof MediaMetadata === 'function') {
      navigator.mediaSession.metadata = new MediaMetadata({ title: dayName(data.date) + ' 아침', artist: '아침자료함' });
    }
  }

  async function reopen() { resetTracks(); data = null; render(); await refresh(); }
  render();
  return { refresh, reopen, playing: () => !sound.paused };
}
