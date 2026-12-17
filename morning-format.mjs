// 아침자료함 보기용 화면(/morning-view) 글 모양 규칙. 화면 없이 테스트할 수 있게 DOM은 쓰지 않는다.
// 비서는 자료 칸에 평소처럼 쓰되, 줄을 「|」로 나누면 보기용 화면이 표·타일로 그린다(2026-12-17 사무실, 뮤의 보기용 스펙).
// 모양에 안 맞는 줄은 글 그대로 보인다.

// 자료 넣기 칸에 보이는 쓰는 법(placeholder).
export const FORMAT_HINTS = {
  weather: '첫 줄 온도 범위(예: -3° ~ 7°), 둘째 줄 상태, 셋째 줄 옷차림',
  drink: '첫 줄 차 이름, 유산균 줄은 파란 배지로',
  class: '교시 | 시각 | 과목 | 반 (비는 교시·변경·기준은 ※로 시작)',
  meal: '메뉴 한 줄, 칼로리는 따로 한 줄(예: 812kcal)',
  sched: '시각 | 일정 (없으면 「없음」)',
  week: '날짜 | 내용 [마감] D-2',
  stock: '이름 | 값 | 등락(예: 코스피 | 2,950.12 | +0.8%) 네 줄, 해석은 「|」 없이 한 줄',
  news: '갈래 | 1~2문장',
  cheer: '큰 글씨로 보일 한두 문장',
};

export const AUDIO_PARTS = ['title', 'weather', 'drink', 'class', 'meal', 'sched', 'week', 'stock', 'news', 'cheer'];
// 파일 이름 → 음성 번호: 앞 번호(01-title.mp3, 3_class.mp3) 또는 이름(weather.mp3).
export function audioPartOfFile(name) {
  const base = String(name || '').replace(/^.*[\\/]/, '').toLowerCase();
  const num = /^(\d{1,2})(?=[-_ .]|$)/.exec(base);
  if (num) { const n = Number(num[1]); return n >= 1 && n <= AUDIO_PARTS.length ? n : null; }
  const stem = base.replace(/\.mp3$/, '');
  const i = AUDIO_PARTS.indexOf(stem);
  return i >= 0 ? i + 1 : null;
}

export const lines = text => String(text || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
// 「a | b | c」 → ['a','b','c'], 칸이 하나뿐이면 null.
export const cells = line => { const c = line.split('|').map(s => s.trim()); return c.length > 1 ? c : null; };
export const firstLine = text => lines(text)[0] || '';

// 보기용 화면에 쓸 자료: 수합 칸은 듀 수합본, 담당 칸은 담당 자료, 그 밖에는 모두.
export function viewEntries(data, key) {
  const section = data.sections.find(s => s.key === key);
  const list = data.entries.filter(e => e.section === key);
  if (!section) return [];
  if (section.gather) return list.filter(e => e.author === section.gather);
  if (section.writers.length <= 2) return list.filter(e => section.writers.includes(e.author));
  return list;
}

// 줄들을 표 행(칸 2개 이상)과 주석(※·( 로 시작하거나 칸이 하나)으로 나눈다.
export function rowsAndNotes(text) {
  const rows = [], notes = [];
  for (const line of lines(text)) {
    const c = cells(line);
    if (c && !/^[※*]/.test(line)) rows.push(c); else notes.push(line.replace(/^[※*]\s*/, ''));
  }
  return { rows, notes };
}

// 등락 방향: 한국 증시 관례대로 오름=빨강(up), 내림=파랑(down).
export function direction(change) {
  const s = String(change || '').trim();
  if (/^[+▲↑]|상승|오름/.test(s)) return 'up';
  if (/^[-−–▼↓]|하락|내림/.test(s)) return 'down';
  return 'flat';
}

export function stockView(text) {
  const { rows, notes } = rowsAndNotes(text);
  return { tiles: rows.map(([name, value = '', change = '']) => ({ name, value, change, dir: direction(change) })), notes };
}

// 앞으로 7일 한 줄: 「12/19(금) | 공문 제출 [마감] D-2」 → 날짜, 내용, 마감 여부, D-day.
export function weekRow(line) {
  const c = cells(line) || ['', line];
  const date = c[0], rest = c.slice(1).join(' · ');
  const deadline = /\[마감\]/.test(rest);
  const dday = /\bD\s*[-–]\s*(\d+|day|DAY)\b/.exec(rest)?.[0].replace(/\s/g, '').replace(/–/, '-') || '';
  const text = rest.replace(/\[마감\]/g, '').replace(/\bD\s*[-–]\s*(\d+|day|DAY)\b/g, '').replace(/\s{2,}/g, ' ').trim();
  return { date, text, deadline, dday };
}

export function mealView(text) {
  const all = lines(text), kcal = all.filter(l => /kcal|칼로리/i.test(l));
  return { menu: all.filter(l => !kcal.includes(l)).join(' · '), kcal: kcal.join(' · ') };
}

export function drinkView(text) {
  const all = lines(text), probiotic = all.filter(l => /유산균/.test(l));
  const rest = all.filter(l => !probiotic.includes(l));
  return { name: rest[0] || '', more: rest.slice(1), probiotic };
}

// 일정이 비었는지: 자료가 없거나 「없음」·「일정 없음」뿐이면 비었다고 정직하게.
export const isEmptySchedule = text => !lines(text).length || lines(text).every(l => /^(오늘\s*)?(일정\s*)?없음\.?$/.test(l));

// 재생 중인 칸이 고정 재생바에 가리지 않게: 칸 위쪽이 재생바 아래 gap(12px) 자리에 오도록 스크롤할 위치.
export const scrollTarget = (cardTop, scrollY, playerBottom, gap = 12) => Math.max(0, Math.round(cardTop + scrollY - playerBottom - gap));
