// 아침자료함: 모닝브리핑 자료를 비서마다 넣어 두는 곳(2026-12-17 회의실 안건 #15 「모닝 브리핑 및 업무 알림은 누가 메인으로…」 얌 확정).
//   확정 내용: 메인 뮤·백업 젬, 아침자료함을 새로 만들고 듀가 쓰던 「얌의 모닝브리핑」 양식대로 한 눈에 보이게,
//   쌓아 두되 보관 버튼을 누르지 않은 날은 14일 뒤 지운다, 06:40엔 핵심 요약을 보낸다, 일주일(12/18~12/24) 운영 뒤 보고.
// 서버가 지키는 규칙:
//   - 하루(한국 날짜) = 한 장. 칸(날씨·한 잔·수업·점심·일정·증시·시사·응원·그 밖에)마다 담당 비서가 자기 자료를 하나씩 넣고 고친다.
//     날씨·증시·시사는 핔·뮤·땃 원자료 + 듀 수합본. 화면은 따로 떨어진 주소 /morning (폰 북마크용, 비서실 방 줄에는 없다).
//     상태는 확인 완료·변경 없음(ok) / 변경 있음(changed) / 미확인(unknown). 출처·기준 시각·「이미 알림」을 같이 남긴다.
//   - 06:40 핵심 요약은 먼저 보낸 비서 한 명만 기록한다(두 번 보내지 않게). 같은 비서는 고칠 수 있다.
//   - 보관은 얌만 누른다. 보관하지 않은 날은 14일이 지나면 열 때·쓸 때 지운다.
import { AGENTS, LABELS } from '../../collab-roster.mjs';
import { json } from './_lib.js';

export const morningSchema = [
  "CREATE TABLE IF NOT EXISTS morning_days (date TEXT PRIMARY KEY, kept INTEGER NOT NULL DEFAULT 0, kept_at INTEGER, summary TEXT, summary_by TEXT, summary_at INTEGER, created_at INTEGER NOT NULL) WITHOUT ROWID",
  "CREATE TABLE IF NOT EXISTS morning_entries (id INTEGER PRIMARY KEY, date TEXT NOT NULL, section TEXT NOT NULL, author TEXT NOT NULL, status TEXT NOT NULL CHECK(status IN ('ok','changed','unknown')), body TEXT NOT NULL, source TEXT NOT NULL DEFAULT '', as_of TEXT NOT NULL DEFAULT '', notified INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, UNIQUE(date,section,author))",
  "CREATE INDEX IF NOT EXISTS morning_entries_date ON morning_entries(date,section)",
  // 음성(2026-12-17 사무실, 뮤 요청): 뮤가 섹션별 mp3를 하루 10개 올린다. 파일은 날짜·번호마다 하나.
  "CREATE TABLE IF NOT EXISTS morning_audio (date TEXT NOT NULL, part INTEGER NOT NULL, mime TEXT NOT NULL, byte_size INTEGER NOT NULL, data BLOB NOT NULL, author TEXT NOT NULL, updated_at INTEGER NOT NULL, PRIMARY KEY(date,part))",
];
// 듀의 「얌의 모닝브리핑」 카드 순서. 주말엔 수업·점심이 없다(칸은 그대로 두고 화면에서 「주말 쉼」으로 보인다).
export const SECTIONS = [
  ['weather', '날씨'], ['drink', '하루를 여는 한 잔'], ['class', '오늘 수업'], ['meal', '점심'],
  ['sched', '일정·마감'], ['week', '앞으로 7일'], ['stock', '증시'], ['news', '시사'], ['cheer', '응원'], ['etc', '그 밖에'],
  ['feedback', '얌 피드백'],
];
export const SECTION_KEYS = SECTIONS.map(([k]) => k);
export const STATUS = { ok: '확인 완료·변경 없음', changed: '변경 있음', unknown: '미확인' };
// 칸 담당(2026-12-17 대표님): 수업·점심·한 잔·응원 = 듀, 일정·마감 = 뮤,
//   날씨·증시·시사 = 핔·뮤·땃이 원자료를 올리고 듀가 모아 한 칸으로 정리(듀 자료가 그 칸의 수합본), 그 밖에 = 누구나.
//   젬은 지금 밖에 쓸 수 없어서 칸을 맡지 않는다(뮤가 옮겨 적을 땐 출처 칸에 「젬 메모 06:10」처럼).
//   앞으로 7일(마감·D-day) = 뮤(2026-12-17 사무실, 뮤의 보기용 페이지 스펙에서 일정 다음 칸).
export const OWNERS = { class: ['du'], meal: ['du'], drink: ['du'], cheer: ['du'], sched: ['mu'], week: ['mu'] };
export const GATHER = { sections: ['weather', 'stock', 'news'], from: ['pik', 'mu', 'ttat'], by: 'du' };
export const MAIN = 'mu';
// 얌 피드백 칸(2026-12-18 대표님 요청): 일주일 실험 동안 날짜별로 마음에 안 드는 점을 대표님이 적어 둔다. 비서는 읽기만 한다.
export const writersOf = section => section === 'feedback' ? ['admin'] : OWNERS[section] || (GATHER.sections.includes(section) ? [...GATHER.from, GATHER.by] : AGENTS);
// 음성 파일 번호와 보기용 화면 칸(파일 이름 01-title.mp3 ~ 10-cheer.mp3). title은 머리(제목·한 줄 요약).
export const AUDIO_PARTS = ['title', 'weather', 'drink', 'class', 'meal', 'sched', 'week', 'stock', 'news', 'cheer'];
export const AUDIO_BY = ['mu'];
export const MAX_AUDIO_BYTES = 1536 * 1024;
export const audioPart = raw => {
  if (typeof raw !== 'string') return null;
  const n = /^\d{1,2}$/.test(raw) ? Number(raw) : AUDIO_PARTS.indexOf(raw) + 1;
  return n >= 1 && n <= AUDIO_PARTS.length ? n : null;
};
export const audioFileName = part => String(part).padStart(2, '0') + '-' + AUDIO_PARTS[part - 1] + '.mp3';
// mp3인지 앞 몇 바이트로 본다: ID3 태그로 시작하거나 MPEG 오디오 프레임 동기(0xFFE)로 시작.
export const looksLikeMp3 = bytes => bytes.length > 4 && ((bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0));
export const KEEP_DAYS = 14, MAX_BODY = 2000, MAX_SUMMARY = 2000, MAX_SOURCE = 200, MAX_AS_OF = 40, LIST_DAYS = 30;
// 한국 시각(분) 기준 차례 창: 원자료(날씨·증시·시사)는 05:00~06:00, 듀 수합은 06:00~06:30, 담당 칸은 05:00~06:30
//   (06:30 지나면 빈 칸은 「미확인」), 뮤 핵심 요약은 06:15~09:00.
export const FILL_FROM = 5 * 60, RAW_UNTIL = 6 * 60, FILL_UNTIL = 6 * 60 + 30, SUMMARY_FROM = 6 * 60 + 15, SUMMARY_UNTIL = 9 * 60;
const KST = 9 * 3600e3, DAY = 86400e3;
const fail = (error, status = 400) => json({ error }, status);
export const kstDate = (at = Date.now()) => new Date(at + KST).toISOString().slice(0, 10);
export const kstMinutes = (at = Date.now()) => { const d = new Date(at + KST); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
const shift = (date, days) => new Date(Date.parse(date + 'T00:00:00Z') + days * DAY).toISOString().slice(0, 10);
export const validDate = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + 'T00:00:00Z')) && new Date(s + 'T00:00:00Z').toISOString().startsWith(s);
const clip = s => typeof s === 'string' ? s.trim() : '';
const len = s => [...s].length;

// 보관하지 않은 지 14일이 지난 날을 지운다(오늘 기준 14일 전보다 앞선 날).
export async function tidyMorning(DB, at = Date.now()) {
  const cutoff = shift(kstDate(at), -KEEP_DAYS);
  await DB.batch([
    DB.prepare('DELETE FROM morning_entries WHERE date<? AND date NOT IN (SELECT date FROM morning_days WHERE kept=1)').bind(cutoff),
    DB.prepare('DELETE FROM morning_audio WHERE date<? AND date NOT IN (SELECT date FROM morning_days WHERE kept=1)').bind(cutoff),
    DB.prepare('DELETE FROM morning_days WHERE date<? AND kept=0').bind(cutoff),
  ]);
}

// 하루 한 장: 칸 목록, 그날 자료, 핵심 요약, 보관 여부, 지울 날, 최근 날짜 목록(30일).
export async function loadMorning(DB, viewer, { date } = {}, at = Date.now()) {
  await tidyMorning(DB, at);
  const today = kstDate(at);
  const day = date || today;
  const [dayRow, entries, days, audio] = await DB.batch([
    DB.prepare('SELECT date,kept,kept_at,summary,summary_by,summary_at FROM morning_days WHERE date=?').bind(day),
    DB.prepare('SELECT id,section,author,status,body,source,as_of,notified,created_at,updated_at FROM morning_entries WHERE date=? ORDER BY section,updated_at').bind(day),
    DB.prepare('SELECT d.date,d.kept,d.summary IS NOT NULL AS summarized,(SELECT COUNT(*) FROM morning_entries e WHERE e.date=d.date) AS entries FROM morning_days d ORDER BY d.date DESC LIMIT ' + LIST_DAYS),
    DB.prepare('SELECT part,byte_size,author,updated_at FROM morning_audio WHERE date=? ORDER BY part').bind(day),
  ]);
  const row = dayRow.results[0] || { date: day, kept: 0, kept_at: null, summary: null, summary_by: null, summary_at: null };
  const weekday = new Date(day + 'T00:00:00Z').getUTCDay();
  return {
    viewer, today, date: day, weekend: weekday === 0 || weekday === 6,
    // 그날 06:30이 지났으면 아직 빈 칸은 「미확인」으로 본다.
    late: day < today || (day === today && kstMinutes(at) >= FILL_UNTIL),
    sections: SECTIONS.map(([key, label]) => ({ key, label, writers: writersOf(key), gather: GATHER.sections.includes(key) ? GATHER.by : null })),
    status: STATUS, main: MAIN,
    day: { ...row, kept: Boolean(row.kept), delete_after: row.kept ? null : shift(day, KEEP_DAYS + 1) },
    entries: entries.results.map(e => ({ ...e, notified: Boolean(e.notified) })),
    days: days.results.map(d => ({ date: d.date, kept: Boolean(d.kept), summarized: Boolean(d.summarized), entries: d.entries })),
    audio_parts: AUDIO_PARTS, audio_by: AUDIO_BY,
    audio: audio.results.map(a => ({ part: a.part, key: AUDIO_PARTS[a.part - 1], file: audioFileName(a.part), bytes: a.byte_size, author: a.author, updated_at: a.updated_at })),
  };
}

// 차례 주소(/api/collab-turns)에 넣을 아침자료함 차례. 내용 없이 「오늘 내 몫이 비었는지」만:
//   - fill(05:00~06:30): 담당 칸(듀: 수업·점심·한 잔·응원, 뮤: 일정·마감) 중 아직 빈 칸이 있는 담당
//   - raw(05:00~06:00): 날씨·증시·시사에 아직 원자료를 하나도 안 올린 핔·뮤·땃
//   - gather(06:00~06:30): 날씨·증시·시사 중 듀 수합본이 없는 칸이 있으면 듀
//   - summary(06:15~09:00): 오늘 핵심 요약이 아직 없으면 메인(뮤)
export async function morningTurns(DB, at = Date.now()) {
  const date = kstDate(at), min = kstMinutes(at);
  if (min < FILL_FROM || min >= SUMMARY_UNTIL) return [];
  const start = Date.parse(date + 'T00:00:00Z') - KST, since = m => start + m * 60e3;
  const [done, day] = await DB.batch([
    DB.prepare('SELECT DISTINCT author,section FROM morning_entries WHERE date=?').bind(date),
    DB.prepare('SELECT summary_by FROM morning_days WHERE date=? AND summary IS NOT NULL').bind(date),
  ]);
  const has = new Set(done.results.map(r => r.author + ':' + r.section));
  const turns = [];
  if (min < FILL_UNTIL) {
    const owners = [...new Set(Object.values(OWNERS).flat())];
    for (const role of owners) {
      const empty = Object.keys(OWNERS).filter(k => OWNERS[k].includes(role) && !has.has(role + ':' + k));
      if (empty.length) turns.push({ date, role, phase: 'fill', sections: empty, since: since(FILL_FROM) });
    }
  }
  if (min < RAW_UNTIL) for (const role of GATHER.from) {
    if (!GATHER.sections.some(k => has.has(role + ':' + k))) turns.push({ date, role, phase: 'raw', sections: GATHER.sections, since: since(FILL_FROM) });
  }
  if (min >= RAW_UNTIL && min < FILL_UNTIL) {
    const empty = GATHER.sections.filter(k => !has.has(GATHER.by + ':' + k));
    if (empty.length) turns.push({ date, role: GATHER.by, phase: 'gather', sections: empty, since: since(RAW_UNTIL) });
  }
  if (min >= SUMMARY_FROM && !day.results.length) turns.push({ date, role: MAIN, phase: 'summary', sections: [], since: since(SUMMARY_FROM) });
  return turns;
}

export async function morningWrite(DB, viewer, input, at = Date.now()) {
  const isAgent = AGENTS.includes(viewer);
  if (viewer !== 'admin' && !isAgent) return fail('아침자료함에 쓸 수 없어요.', 403);
  const { action } = input || {};
  const today = kstDate(at);
  const date = input?.date === undefined ? today : input.date;
  if (!validDate(date)) return fail('날짜는 YYYY-MM-DD로 보내 주세요.');
  await tidyMorning(DB, at);
  const ensureDay = DB.prepare('INSERT INTO morning_days(date,created_at) VALUES(?,?) ON CONFLICT(date) DO NOTHING').bind(date, at);

  // 보관: 얌만. 보관한 날은 14일이 지나도 지우지 않는다. 보관을 풀면 그날부터 다시 14일 기준.
  if (action === 'keep') {
    if (viewer !== 'admin') return fail('보관은 대표님만 할 수 있어요.', 403);
    const kept = input.kept !== false;
    const exists = await DB.prepare('SELECT date FROM morning_days WHERE date=?').bind(date).first();
    if (!exists) return fail('그날 자료가 없어요.', 404);
    await DB.prepare('UPDATE morning_days SET kept=?, kept_at=? WHERE date=?').bind(kept ? 1 : 0, kept ? at : null, date).run();
    return json({ date, kept }, 200);
  }

  // 얌 피드백: 대표님만, 지난 날짜에도 적을 수 있다. 빈 내용으로 보내면 지운다.
  if (action === 'feedback') {
    if (viewer !== 'admin') return fail('피드백은 대표님만 적을 수 있어요.', 403);
    const body = clip(input.body);
    if (len(body) > MAX_BODY) return fail('피드백은 ' + MAX_BODY + '자까지예요.');
    if (!body) {
      await DB.prepare('DELETE FROM morning_entries WHERE date=? AND section=? AND author=?').bind(date, 'feedback', 'admin').run();
      return json({ date, section: 'feedback', cleared: true }, 200);
    }
    await DB.batch([ensureDay,
      DB.prepare('INSERT INTO morning_entries(date,section,author,status,body,source,as_of,notified,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?) ' +
        'ON CONFLICT(date,section,author) DO UPDATE SET body=excluded.body, updated_at=excluded.updated_at')
        .bind(date, 'feedback', 'admin', 'ok', body, '', '', 0, at, at)]);
    return json({ date, section: 'feedback' }, 201);
  }

  // 비서가 쓰는 건 오늘과 어제, 내일(늦게 온 자료는 다음 날로)까지만.
  if (![shift(today, -1), today, shift(today, 1)].includes(date)) return fail('어제·오늘·내일 자료만 넣을 수 있어요.');

  // 06:40 핵심 요약 기록: 먼저 보낸 비서 한 명만. 같은 비서는 고칠 수 있다.
  if (action === 'summary') {
    if (!isAgent) return fail('핵심 요약은 비서가 보내고 남겨요.', 403);
    const body = clip(input.body);
    if (!body) return fail('보낸 핵심 요약을 써 주세요.');
    if (len(body) > MAX_SUMMARY) return fail('핵심 요약은 ' + MAX_SUMMARY + '자까지예요.');
    await DB.batch([ensureDay,
      DB.prepare('UPDATE morning_days SET summary=?, summary_by=?, summary_at=? WHERE date=? AND (summary_by IS NULL OR summary_by=?)').bind(body, viewer, at, date, viewer)]);
    const row = await DB.prepare('SELECT summary_by,summary_at FROM morning_days WHERE date=?').bind(date).first();
    if (row.summary_by !== viewer) return json({ error: '이미 ' + (LABELS[row.summary_by] || '다른 비서') + '가 핵심 요약을 보냈어요. 두 번 보내지 말아 주세요.', summary_by: row.summary_by, summary_at: row.summary_at }, 409);
    return json({ date, summary_by: viewer, summary_at: at }, 201);
  }

  // 음성 지우기: 올린 비서(뮤)만. part가 없으면 그날 음성을 모두 지운다.
  if (action === 'audio-clear') {
    if (!AUDIO_BY.includes(viewer)) return fail('음성은 ' + AUDIO_BY.map(r => LABELS[r]).join('·') + '만 올리고 지워요.', 403);
    const part = input.part === undefined ? null : audioPart(String(input.part));
    if (input.part !== undefined && !part) return fail('음성 번호는 1~' + AUDIO_PARTS.length + '이에요.');
    if (part) await DB.prepare('DELETE FROM morning_audio WHERE date=? AND part=?').bind(date, part).run();
    else await DB.prepare('DELETE FROM morning_audio WHERE date=?').bind(date).run();
    return json({ date, part, cleared: true }, 200);
  }

  const section = input?.section;
  if (!SECTION_KEYS.includes(section)) return fail('칸은 ' + SECTION_KEYS.join(', ') + ' 중 하나예요.');

  // 내 자료 지우기(잘못 넣었을 때).
  if (action === 'clear') {
    if (!isAgent) return fail('자기 자료만 지울 수 있어요.', 403);
    await DB.prepare('DELETE FROM morning_entries WHERE date=? AND section=? AND author=?').bind(date, section, viewer).run();
    return json({ date, section, cleared: true }, 200);
  }

  if (action !== 'entry') return fail('지원하지 않는 동작이에요.');
  if (!isAgent) return fail('자료는 비서가 넣어요. 대표님은 보관만 누르면 돼요.', 403);
  if (!writersOf(section).includes(viewer)) return fail('「' + SECTIONS.find(([k]) => k === section)[1] + '」 칸은 ' + writersOf(section).map(r => LABELS[r]).join('·') + ' 담당이에요.', 403);
  const status = input.status === undefined ? 'ok' : input.status;
  if (!STATUS[status]) return fail('상태는 ok(확인 완료·변경 없음), changed(변경 있음), unknown(미확인) 중 하나예요.');
  const body = clip(input.body);
  if (!body) return fail('자료 내용을 써 주세요.');
  if (len(body) > MAX_BODY) return fail('한 칸에 ' + MAX_BODY + '자까지 넣을 수 있어요.');
  const source = clip(input.source), asOf = clip(input.as_of);
  if (len(source) > MAX_SOURCE) return fail('출처는 ' + MAX_SOURCE + '자까지예요.');
  if (len(asOf) > MAX_AS_OF) return fail('기준 시각은 ' + MAX_AS_OF + '자까지예요.');
  const notified = input.notified === true ? 1 : 0;
  await DB.batch([ensureDay,
    DB.prepare('INSERT INTO morning_entries(date,section,author,status,body,source,as_of,notified,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?) ' +
      'ON CONFLICT(date,section,author) DO UPDATE SET status=excluded.status, body=excluded.body, source=excluded.source, as_of=excluded.as_of, notified=excluded.notified, updated_at=excluded.updated_at')
      .bind(date, section, viewer, status, body, source, asOf, notified, at, at)]);
  const row = await DB.prepare('SELECT id FROM morning_entries WHERE date=? AND section=? AND author=?').bind(date, section, viewer).first();
  return json({ id: row?.id, date, section }, 201);
}

// 음성 올리기: POST ?morning=1&audio=<1~10 또는 title·weather…>&date=YYYY-MM-DD, 본문은 mp3 바이트 그대로(content-type: audio/mpeg).
//   같은 날 같은 번호를 다시 올리면 바뀐다. 뮤만, 어제·오늘·내일 날짜만, 파일 하나 1.5MB까지.
export async function morningAudioWrite(DB, viewer, { part: rawPart, date: rawDate, mime, bytes }, at = Date.now()) {
  if (!AUDIO_BY.includes(viewer)) return fail('음성은 ' + AUDIO_BY.map(r => LABELS[r]).join('·') + '만 올려요.', 403);
  const part = audioPart(rawPart);
  if (!part) return fail('음성 번호는 1~' + AUDIO_PARTS.length + ' 또는 ' + AUDIO_PARTS.join(', ') + ' 중 하나예요.');
  const today = kstDate(at), date = rawDate ?? today;
  if (!validDate(date)) return fail('날짜는 YYYY-MM-DD로 보내 주세요.');
  if (![shift(today, -1), today, shift(today, 1)].includes(date)) return fail('어제·오늘·내일 음성만 올릴 수 있어요.');
  if (!/^audio\/(mpeg|mp3)$/i.test(mime || '')) return fail('mp3(content-type: audio/mpeg)만 올릴 수 있어요.', 415);
  if (!bytes) return fail('파일이 ' + Math.round(MAX_AUDIO_BYTES / 1024) + 'KB보다 커요. 비트레이트를 낮춰 다시 올려 주세요.', 413);
  if (!looksLikeMp3(bytes)) return fail('mp3 파일이 아니에요.', 415);
  await tidyMorning(DB, at);
  await DB.batch([
    DB.prepare('INSERT INTO morning_days(date,created_at) VALUES(?,?) ON CONFLICT(date) DO NOTHING').bind(date, at),
    DB.prepare('INSERT INTO morning_audio(date,part,mime,byte_size,data,author,updated_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(date,part) DO UPDATE SET mime=excluded.mime, byte_size=excluded.byte_size, data=excluded.data, author=excluded.author, updated_at=excluded.updated_at')
      .bind(date, part, 'audio/mpeg', bytes.length, bytes, viewer, at),
  ]);
  return json({ date, part, key: AUDIO_PARTS[part - 1], file: audioFileName(part), bytes: bytes.length }, 201);
}

// 음성 받기: GET ?morning=1&audio=<번호>&date=… → mp3 바이트.
export async function morningAudioRead(DB, { part: rawPart, date: rawDate }, at = Date.now()) {
  const part = audioPart(rawPart);
  if (!part) return fail('음성 번호는 1~' + AUDIO_PARTS.length + '이에요.');
  const date = rawDate ?? kstDate(at);
  if (!validDate(date)) return fail('날짜는 YYYY-MM-DD로 보내 주세요.');
  const row = await DB.prepare('SELECT mime,data FROM morning_audio WHERE date=? AND part=?').bind(date, part).first();
  if (!row) return fail('그 음성이 없어요.', 404);
  const data = new Uint8Array(row.data); // D1은 BLOB을 배열이나 ArrayBuffer로 돌려준다
  return new Response(data, { headers: { 'content-type': row.mime, 'cache-control': 'private, max-age=300', 'content-length': String(data.byteLength) } });
}
