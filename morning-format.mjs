// 아침자료함 보기용 화면(/morning-view) 글 모양 규칙. 화면 없이 테스트할 수 있게 DOM은 쓰지 않는다.
// 비서는 자료 칸에 평소처럼 쓰되, 줄을 「|」로 나누면 보기용 화면이 표·타일로 그린다(2026-12-17 사무실, 뮤의 보기용 스펙).
// 모양에 안 맞는 줄은 글 그대로 보인다.
// 2026-12-17 뮤 2차 요청: 「|」 없이 줄글로 써도 아래 ○○View가 온도·교시·메뉴·지수 같은 것을 찾아 같은 모양으로 그린다.

// 자료 넣기 칸에 보이는 쓰는 법(placeholder).
export const FORMAT_HINTS = {
  weather: '첫 줄 온도 범위(예: -3° ~ 7°), 둘째 줄 상태(예: 맑음, 오후 구름), 셋째 줄 옷차림',
  drink: '첫 줄 차 이름만(예: 포트넘 앤 메이슨 로열 블렌드), 둘째 줄 한마디, 유산균 줄은 파란 배지로',
  class: '한 줄에 한 교시: 교시 | 시각 | 과목 | 반(예: 2교시 | 09:35 | 국어 | 3-2), 비는 교시·변경·기준은 ※로 시작',
  meal: '메뉴를 쉼표로 한 줄, 칼로리는 따로 한 줄(예: 812kcal), 덧붙일 말은 ※로 시작',
  sched: '한 줄에 하나, 시간순: 시각 | 일정(예: 12:00 | 신청 서류 수령), 없으면 「없음」',
  week: '한 줄에 하나: 날짜 | 내용 [마감] (예: 12/22(월) | 결과표 제출 [마감]) — D-day는 화면이 셈',
  stock: '이름 | 값 | 등락 네 줄(예: 코스피 | 2,950.12 | +0.8%), 해석은 「|」 없이 한 줄',
  news: '한 줄에 하나: 갈래 | 1~2문장(예: 교육 | 국교위가 첫 토론회를 열었어요.)',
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

// 일정이 비었는지: 자료가 없거나 「없음」·「일정 없음」뿐이면 비었다고 정직하게.
export const isEmptySchedule = text => !lines(text).length || lines(text).every(l => /^(오늘\s*)?(일정\s*)?없음\.?$/.test(l));

// 재생 중인 칸이 고정 재생바에 가리지 않게: 칸 위쪽이 재생바 아래 gap(12px) 자리에 오도록 스크롤할 위치.
export const scrollTarget = (cardTop, scrollY, playerBottom, gap = 12) => Math.max(0, Math.round(cardTop + scrollY - playerBottom - gap));


// ── 줄글도 모양 있게(2026-12-17 뮤 2차 요청: 보기용 카드가 너무 줄글) ─────────────────
// 비서가 「|」 형식 대신 문장으로 써도 원래 모닝브리핑처럼 보이도록, 칸마다 문장에서 필요한 조각을 찾는다.
// 찾지 못한 문장은 버리지 않고 작은 주석으로 남긴다(내용을 잃지 않게).

// 보기용 화면에서 뺄 작업 메타 줄: 출처·기준 시각·서명(— 뮤) 같은 것.
const META = /^[(\[]\s*(출처|기준|자료|source)(?=[\s:：)\]])|^(출처|기준\s*시각|기준|자료|source|작성|수합)\s*[:：]|^[—–-]\s*(듀|뮤|땃|핔|젬)\s*$/i;
export const contentLines = text => lines(text).filter(l => !META.test(l));

// 문장 나누기: 마침표·물음표·느낌표 뒤 빈칸, 줄바꿈.
export const sentences = text => contentLines(text).flatMap(l => l.split(/(?<=[.!?])\s+/)).map(s => s.trim()).filter(Boolean);
// 「내일 12/18(금) 」 같은 앞머리를 뗀다.
const stripLead = s => s.replace(/^(오늘|내일|어제)\s*(\d{1,2}\/\d{1,2}(\([^)]*\))?)?\s*/, '');
const formatted = text => contentLines(text).some(l => cells(l) || /^[※*]/.test(l));

const TEMP = /-?\d+(?:\.\d+)?(?:\s*[~～]\s*-?\d+(?:\.\d+)?)?\s*(?:℃|°C?|도)/g;
const WEAR = /옷|겉옷|패딩|코트|외투|장갑|목도리|머플러|마스크|우산|챙기|입고|입으|껴입|따뜻하게/;
export function weatherView(text) {
  const all = contentLines(text);
  if (!all.length) return { temp: '', state: [], wear: [], notes: [] };
  // 형식대로 쓴 것: 첫 줄이 짧은 온도 줄.
  if (all[0].length <= 24 && /[°℃]|\d도/.test(all[0]) && !/[요다]\.?$/.test(all[0])) return { temp: all[0], state: all[1] ? [all[1]] : [], wear: all.slice(2), notes: [] };
  const list = sentences(text), state = [], wear = [];
  let temp = '';
  const lo = /최저\s*(?:기온)?\s*(-?\d+(?:\.\d+)?(?:\s*[~～]\s*-?\d+(?:\.\d+)?)?)/.exec(text), hi = /최고\s*(?:기온)?\s*(-?\d+(?:\.\d+)?(?:\s*[~～]\s*-?\d+(?:\.\d+)?)?)/.exec(text);
  const t = m => m[1].replace(/\s/g, '').replace('～', '~');
  if (lo && hi) temp = /~/.test(t(lo) + t(hi)) ? '최저 ' + t(lo) + '° · 최고 ' + t(hi) + '°' : t(lo) + '° ~ ' + t(hi) + '°';
  else {
    const nums = (text.match(TEMP) || []).flatMap(t => t.match(/-?\d+(?:\.\d+)?/g)).map(Number);
    if (nums.length >= 2) temp = Math.min(...nums) + '° ~ ' + Math.max(...nums) + '°';
    else if (nums.length) temp = nums[0] + '°';
  }
  for (const s of list) {
    if (WEAR.test(s)) wear.push(s);
    else if (temp && /최저|최고|기온/.test(s) && !/비|눈|맑|흐|구름|바람|미세먼지/.test(s)) continue; // 온도만 말한 문장은 큰 숫자로 갈음
    else state.push(stripLead(s));
  }
  return { temp, state, wear, notes: [] };
}

const TEA_START = /(포트넘|위타드|다만|오설록|트와이닝|TWG|로네펠트|마리아주|도밍고|러시안|얼\s?그레이|잉글리시|피카딜리|자스민|재스민|베리|피치|히비스커스|루이보스|메밀차|꿀홍차|핫초코|드립\s?커피|커피|라떼|홍차|녹차|보이차|캐모마일|페퍼민트)/;
const TEA_END = /^[^,.!?]*?(블렌드|그레이|티|홍차|녹차|커피|라떼|루이보스|캐러밴|자스민|재스민|로즈|크러시|시트러스|메밀차|핫초코|보이차|캐모마일|페퍼민트|히비스커스)(?=[에을를이가로와과랑도]|\s|,|\.|!|\?|$)/;
// 문장에서 차 이름만 떼어 낸다(못 찾으면 '').
export function teaName(text) {
  const m = TEA_START.exec(text);
  if (!m) return '';
  return TEA_END.exec(text.slice(m.index))?.[0].trim() || '';
}
// 한 잔: 첫 줄이 차 이름(형식) 또는 문장 속 차 이름을 크게, 유산균은 배지.
export function drinkView(text) {
  const all = contentLines(text), probiotic = all.filter(l => /유산균/.test(l));
  const rest = all.filter(l => !probiotic.includes(l));
  const short = l => l.length <= 28 && !/[요다]\.?$|[?!]$/.test(l);
  const prose = all.some(l => l.length > 28 && /[.!?]\s/.test(l));
  if (!prose && (!rest.length || short(rest[0]))) return { name: rest[0] || '', more: rest.slice(1), probiotic };
  // 줄글: 유산균 문장을 떼고, 차 이름을 찾아 크게.
  const list = sentences(text), pro = list.filter(s => /유산균/.test(s)), other = list.filter(s => !/유산균/.test(s));
  return { name: teaName(other.join(' ')), more: other, probiotic: pro };
}

// 수업: 「교시 | 시각 | 과목 | 반」 표, 또는 문장 속 「2교시 09:35 3-2」를 찾아 행으로. 나머지는 주석.
const PERIOD = /(\d\s*교시|점심|조회|종례|아침\s*자습|방과\s*후)\s*(?:\(?\s*(\d{1,2}:\d{2})\s*\)?)?\s*([^,.\n]*)/g;
export function classView(text) {
  const { rows, notes } = rowsAndNotes(contentLines(text).join('\n'));
  if (rows.length) return { rows, notes };
  const out = [], left = [];
  for (const s of sentences(text)) {
    const found = [...s.matchAll(PERIOD)].filter(m => m[2] || /\d+\s*-\s*\d+|반|국어|지도|자습|보강/.test(m[3]));
    if (!found.length) { left.push(stripLead(s)); continue; }
    for (const m of found) out.push([m[1].replace(/\s+/g, ''), m[2] || '', m[3].replace(/(이에요|예요|입니다|이고|고)$/, '').trim()].filter((c, i) => i < 2 || c));
  }
  return { rows: out, notes: left };
}

// 점심: 메뉴 한 문단 + 칼로리 따로. 「내일 점심은 A, B이에요 (944kcal).」도 메뉴와 칼로리로 나눈다.
export function mealView(text) {
  const all = contentLines(text);
  const kcalOf = s => /([\d.,]+\s*kcal)/i.exec(s)?.[1].replace(/\s+/, '') || '';
  if (all.length && !all.some(l => /[요다]\.?\s*(\([^)]*\))?\.?$/.test(l) && l.length > 30)) {
    const kcal = all.filter(l => /kcal|칼로리/i.test(l));
    return { menu: all.filter(l => !kcal.includes(l) && !/^[※*]/.test(l)).join(' · '), kcal: kcal.join(' · '), notes: all.filter(l => /^[※*]/.test(l)).map(l => l.replace(/^[※*]\s*/, '')) };
  }
  let menu = '', kcal = '';
  const notes = [];
  for (const s of sentences(text)) {
    const k = kcalOf(s);
    if (k) kcal = kcal || k;
    if (!menu && (/점심|급식|메뉴/.test(s) || k) && /,/.test(s)) {
      menu = stripLead(s).replace(/\(?\s*[\d.,]+\s*kcal\s*\)?/i, '').replace(/^(점심|급식|메뉴)\s*(메뉴)?\s*(은|는)\s*/, '')
        .replace(/\s*(이에요|예요|입니다|이고요?|요)?\s*\.?\s*$/, '').replace(/\s*,\s*/g, ' · ').trim();
    } else if (!k || s.replace(/\(?\s*[\d.,]+\s*kcal\s*\)?/i, '').trim().length > 4) notes.push(stripLead(s));
  }
  return { menu, kcal, notes };
}

// 일정·앞으로 7일 한 줄 → [시각 또는 이름, 내용]. 「- 12:00 서류 수령」, 「아침: 결재」, 「12:00 | 서류」 모두.
const TIME = /^(\d{1,2}:\d{2}(?:\s*[~～–-]\s*\d{1,2}:\d{2})?)\s*[:：|-]?\s*(.+)$/;
const isHeading = l => /^(오늘|내일)?\s*(\(?\d{1,2}\/\d{1,2}(\([^)]*\))?\)?)?\s*일정(·마감)?\s*(이에요|입니다)?[.:]?$/.test(l);
export function schedRow(line) {
  const l = line.replace(/^[-•·*]\s*/, '');
  const c = cells(l);
  if (c) return [c[0], c.slice(1).join(' · ')];
  const t = TIME.exec(l);
  if (t) return [t[1].replace(/\s/g, ''), t[2]];
  const label = /^([^:：]{1,8})\s*[:：]\s*(.+)$/.exec(l);
  if (label) return [label[1], label[2]];
  return null;
}
export function schedView(text) {
  const rows = [], notes = [];
  const src = contentLines(text).length > 1 ? contentLines(text) : sentences(text);
  for (const l of src) {
    if (isHeading(l.replace(/^[-•·*]\s*/, ''))) continue;
    if (/^[※*]/.test(l)) { notes.push(l.replace(/^[※*]\s*/, '')); continue; }
    const r = schedRow(l);
    if (r) rows.push(r); else notes.push(stripLead(l));
  }
  // 시간순: 시각이 있는 행끼리만 시각 순서로(아침·마감 같은 이름 행은 제자리).
  const timed = rows.map((r, i) => /^\d/.test(r[0]) ? i : -1).filter(i => i >= 0);
  const sorted = timed.map(i => rows[i]).sort((a, b) => toMin(a[0]) - toMin(b[0]));
  timed.forEach((i, k) => { rows[i] = sorted[k]; });
  return { rows, notes };
}
const toMin = t => { const m = /(\d{1,2}):(\d{2})/.exec(t); return m ? Number(m[1]) * 60 + Number(m[2]) : 0; };

// D-day: 그날(base, YYYY-MM-DD)부터 「12/22」까지 며칠.
export function ddayOf(date, base) {
  const m = /(\d{1,2})\/(\d{1,2})/.exec(date || ''), b = /^(\d{4})-(\d{2})-(\d{2})$/.exec(base || '');
  if (!m || !b) return '';
  const from = Date.UTC(+b[1], +b[2] - 1, +b[3]);
  let to = Date.UTC(+b[1], +m[1] - 1, +m[2]);
  if (to < from - 180 * 86400e3) to = Date.UTC(+b[1] + 1, +m[1] - 1, +m[2]); // 12월에 본 1월 날짜
  const n = Math.round((to - from) / 86400e3);
  return n === 0 ? 'D-day' : n > 0 ? 'D-' + n : '';
}

// 앞으로 7일 한 줄: 「12/19(금) | 공문 제출 [마감] D-2」 또는 「12/19(금) 공문 제출 마감」.
export function weekRow(line, base) {
  const l = line.replace(/^[-•·*]\s*/, '');
  let c = cells(l);
  if (!c) { const m = /^(\d{1,2}\/\d{1,2}(?:\s*[~～-]\s*\d{1,2}(?:\/\d{1,2})?)?(?:\s*\([^)]*\))?)\s*[:：-]?\s*(.+)$/.exec(l); c = m ? [m[1], m[2]] : ['', l]; }
  const date = c[0], rest = c.slice(1).join(' · ');
  const deadline = /\[마감\]|마감/.test(rest);
  let dday = /\bD\s*[-–]\s*(\d+|day|DAY)\b/.exec(rest)?.[0].replace(/\s/g, '').replace(/–/, '-') || '';
  if (!dday && base) dday = ddayOf(date, base);
  const text = rest.replace(/\[마감\]/g, '').replace(/\bD\s*[-–]\s*(\d+|day|DAY)\b/g, '').replace(/\s{2,}/g, ' ').trim();
  return { date, text, deadline, dday };
}
export function weekView(text, base) {
  return contentLines(text).filter(l => !isHeading(l) && !/^(앞으로\s*7일|이번\s*주)\s*[:：]?$/.test(l)).map(l => weekRow(l, base));
}

// 증시: 「|」 네 줄이 없으면 문장에서 지수·환율 값과 등락을 찾아 타일로. 첫 문장은 한 줄 해석.
const MARKETS = ['코스피', '코스닥', '원\\/달러', '원·달러', '환율', 'S&P\\s?500', '나스닥', '다우', '닛케이', '니케이', '상하이', '비트코인'];
const MARKET = new RegExp('(' + MARKETS.join('|') + ')(?:\\s*지수)?\\s*(?:은|는|이|가)?\\s*(?:종가\\s*)?([\\d,]+(?:\\.\\d+)?\\s*원?)?\\s*\\(?\\s*([+\\-−–▲▼]\\s*[\\d.,]+\\s*%?)?\\s*\\)?', 'g');
export function stockView(text) {
  const { rows, notes } = rowsAndNotes(contentLines(text).join('\n'));
  if (rows.length) return { tiles: rows.map(([name, value = '', change = '']) => ({ name, value, change, dir: direction(change) })), notes, more: [] };
  const found = [], seen = new Set();
  for (const m of contentLines(text).join(' ').matchAll(MARKET)) {
    const name = m[1].replace('원·달러', '원/달러').replace(/S&P\s?500/, 'S&P 500').replace('니케이', '닛케이');
    if (seen.has(name) || (!m[2] && !m[3])) continue;
    seen.add(name);
    const change = (m[3] || '').replace(/\s/g, '').replace(/[−–]/, '-');
    found.push({ name, value: (m[2] || '').trim(), change, dir: direction(change) });
  }
  if (!found.length) return { tiles: [], notes: sentences(text), more: [] };
  const list = sentences(text), mentions = s => found.some(t => s.includes(t.name.split(' ')[0].replace('원/달러', '달러')));
  const reading = list.filter(s => !mentions(s) || s === list[0]).map(stripLead);
  return { tiles: found.slice(0, 4), more: found.slice(4), notes: reading };
}

// 시사: 「갈래 | 문장」, 또는 「하나, …. 둘, ….」 줄글을 항목으로 나누고 갈래를 붙인다.
const KINDS = [['교육', /교육|수능|학교|교사|국교위|교육위|입시|학생|대학|교과/], ['사회', /해킹|유출|사고|화재|경찰|재판|범죄|안전|사망|부상|지진|폭설|한파/],
  ['정치', /국회|대통령|정부|장관|선거|여당|야당|정당|총리/], ['국제', /미국|중국|일본|러시아|우크라|유럽|트럼프|국제|북한|유엔/],
  ['경제', /금리|한은|한국은행|환율|물가|증시|주가|경제|수출|부동산|은행|세금/], ['산업', /기업|인수|합병|출범|항공|반도체|자동차|삼성|현대|LG|SK|배터리/],
  ['과학·IT', /AI|인공지능|과학|우주|IT|앱|플랫폼/], ['문화', /영화|드라마|음악|공연|전시|스포츠|야구|축구/]];
export const newsKind = s => KINDS.find(([, re]) => re.test(s))?.[0] || '시사';
const NEWS_MARK = /(?:^|\s)(?:(?:하나|둘|셋|넷|다섯|첫째|둘째|셋째|넷째)\s*[,，:]|그\s?밖에(?:는|도)?\s*[,，:]?)\s*/g;
export function newsView(text) {
  const { rows, notes } = rowsAndNotes(contentLines(text).join('\n'));
  if (rows.length) return { items: rows.map(([k, ...rest]) => ({ kind: k, text: rest.join(' ') })), notes };
  const body = contentLines(text).join(' ');
  let parts = body.split(NEWS_MARK).map(s => s.trim()).filter(Boolean);
  const marked = parts.length > 1 && NEWS_MARK.test(body);
  if (marked && /가지(예요|입니다)|소식(이에요|입니다)/.test(parts[0])) parts = parts.slice(1);
  if (!marked) parts = contentLines(text).length > 1 ? contentLines(text) : sentences(text).filter(s => !/가지(예요|입니다)\.?$|소식(이에요|입니다)\.?$/.test(s));
  const two = s => s.split(/(?<=[.!?])\s+/).slice(0, 2).join(' ');
  return { items: parts.map(p => ({ kind: newsKind(p), text: two(stripLead(p)) })), notes: [] };
}

// 머리 한 줄: 핵심 요약에서 「12/18(금) 핵심 요약」 같은 제목 줄을 건너뛰고 첫 내용 문장.
export function leadLine(summary) {
  const l = contentLines(summary).find(x => !/핵심\s*요약|^요약\s*[:：]?$/.test(x));
  if (!l) return '';
  return l.replace(/^[-•·*]\s*/, '').replace(/^[^:：]{1,8}[:：]\s*/, '').split(/(?<=[.!?])\s+/)[0];
}
