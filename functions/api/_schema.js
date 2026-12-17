// 표 준비(CREATE IF NOT EXISTS·예전 자료 옮기기)를 요청마다 다 보내지 않는다.
// D1은 요청 하나에 보낼 수 있는 문장 수가 정해져 있어서(무료 요금제 50개, batch 안의 문장도 하나씩 센다),
// 표 준비 문장이 40개를 넘자 비서실 전체가 열리지 않았다(2026-12-17, PR #19 뒤).
// 그래서 묶음(name)마다 문장 목록의 지문(version)을 schema_versions에 적어 두고, 평소엔 그 표를 한 번만 읽는다.
// 문장 목록이 바뀐 묶음만 다시 보낸다. 같은 워커 안에서는 확인한 결과를 기억해 그 한 번도 건너뛴다.
const fingerprint = s => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0;
  return s.length.toString(36) + '-' + h.toString(36);
};
const VERSIONS = 'CREATE TABLE IF NOT EXISTS schema_versions (name TEXT PRIMARY KEY, version TEXT NOT NULL) WITHOUT ROWID';
const known = new WeakMap();
export const BUDGET = 32;

// groups: [[이름, 문장 목록], ...] 순서대로(앞 묶음의 표를 뒤 묶음이 쓸 수 있다).
export async function ensureSchemas(DB, groups) {
  const want = groups.map(([name, list]) => [name, list, fingerprint(list.join('\n'))]);
  let seen = known.get(DB);
  if (!seen) known.set(DB, seen = new Map());
  if (want.every(([name, , v]) => seen.get(name) === v)) return;
  let current = null;
  try {
    const { results } = await DB.prepare('SELECT name,version FROM schema_versions').all();
    current = new Map(results.map(r => [r.name, r.version]));
  } catch { /* 처음: 표가 아직 없다 */ }
  const stale = want.filter(([name, , v]) => current?.get(name) !== v);
  // 한 요청에 보내는 표 준비 문장은 BUDGET개까지. 남은 묶음은 다음 요청이 이어서 한다(처음 한두 번만 그렇다).
  const now = [];
  let size = current ? 1 : 2;
  for (const g of stale) {
    if (now.length && size + g[1].length > BUDGET) break;
    now.push(g); size += g[1].length;
  }
  if (now.length) {
    await DB.batch([
      ...(current ? [] : [DB.prepare(VERSIONS)]),
      ...now.flatMap(([, list]) => list.map(sql => DB.prepare(sql))),
      DB.prepare('INSERT INTO schema_versions(name,version) VALUES ' + now.map(() => '(?,?)').join(',') + ' ON CONFLICT(name) DO UPDATE SET version=excluded.version').bind(...now.flatMap(([name, , v]) => [name, v])),
    ]);
  }
  for (const [name, , v] of want) if (current?.get(name) === v || now.some(g => g[0] === name)) seen.set(name, v);
  return;
}
