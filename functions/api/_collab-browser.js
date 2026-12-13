import { json, sha256 } from './_lib.js';
const NAME = '__Secure-aanah_collab_turn';
const COOKIE_PATH = '/api/admin/collab';
const INVITE_LIFE = 30 * 60 * 1000;
const SESSION_LIFE = 3 * 86400 * 1000;
const keyOk = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const makeKey = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), x=>x.toString(16).padStart(2,'0')).join('');
const fail = (message,status=400) => json({error:message},status);
export const accessSchema = [
  "CREATE TABLE IF NOT EXISTS collab_browser_keys(topic_id INTEGER NOT NULL REFERENCES collab_topics(id), role TEXT NOT NULL, invite_hash TEXT UNIQUE, invite_until INTEGER, session_hash TEXT UNIQUE, session_until INTEGER, runner_hash TEXT UNIQUE, runner_until INTEGER, PRIMARY KEY(topic_id,role)) WITHOUT ROWID",
];

export async function browserActor(request, DB, now=Date.now()) {
  const cookies=(request.headers.get('cookie')||'').split(';').map(part=>part.trim());
  const values=cookies.filter(part=>part.startsWith(NAME+'=')).map(part=>part.slice(NAME.length+1));
  if (!DB || values.length!==1 || !keyOk(values[0])) return null;
  try {
    const hash=await sha256(values[0]);
    return await DB.prepare('SELECT topic_id,role FROM collab_browser_keys WHERE session_hash=? AND session_until>?').bind(hash,now).first();
  } catch { return null; }
}
export async function runnerActor(request, DB, now=Date.now()) {
  const key=/^Bearer ([a-f0-9]{64})$/i.exec(request.headers.get('authorization')||'')?.[1];
  if (!DB || !key) return null;
  try {
    return await DB.prepare('SELECT topic_id,role FROM collab_browser_keys WHERE runner_hash=? AND runner_until>?').bind(await sha256(key),now).first();
  } catch { return null; }
}
export async function redeemBrowser(DB, input, now=Date.now()) {
  if (!keyOk(input?.invite)) return fail('이 연결 링크는 끝났거나 이미 사용됐어요.',401);
  const token=makeKey();
  const [inviteHash,hash]=await Promise.all([sha256(input.invite),sha256(token)]);
  let redeemed;
  try {
    redeemed=await DB.prepare("UPDATE collab_browser_keys SET invite_hash=NULL, invite_until=NULL, session_hash=?, session_until=? WHERE invite_hash=? AND invite_until>? AND EXISTS (SELECT 1 FROM collab_topics t WHERE t.id=topic_id AND t.decision IS NULL) RETURNING role,topic_id").bind(hash,now+SESSION_LIFE,inviteHash,now).first();
  } catch { return fail('연결을 완료하지 못했어요.',503); }
  if(!redeemed) return fail('이 연결 링크는 끝났거나 이미 사용됐어요.',401);
  const res=json({viewer:redeemed.role});
  res.headers.append('Set-Cookie',NAME+'='+token+'; Path='+COOKIE_PATH+'; Max-Age='+SESSION_LIFE/1000+'; Secure; HttpOnly; SameSite=Strict');
  return res;
}
export async function manageBrowser(DB,input,now=Date.now()){
  const { id, role, action }=input;
  const row=await DB.prepare('SELECT assignees,decision FROM collab_topics WHERE id=?').bind(id).first();
  if(!row||!JSON.parse(row.assignees).includes(role)) return fail('이 안건에 등록된 비서가 아니에요.',404);
  if(action==='revoke-browser'){
    await DB.prepare('DELETE FROM collab_browser_keys WHERE topic_id=? AND role=?').bind(id,role).run();
    return json({ok:true});
  }
  if(row.decision) return fail('닫힌 안건에는 비서를 연결할 수 없어요.',409);
  if(action==='register-runner'){
    if(!keyOk(input.hash))return fail('예약 실행용 검증값을 확인해주세요.');
    const taken=await DB.prepare('SELECT topic_id,role FROM collab_browser_keys WHERE runner_hash=?').bind(input.hash).first();
    if(taken&&(Number(taken.topic_id)!==id||taken.role!==role))return fail('다른 비서나 안건에 연결된 검증값이에요.',409);
    await DB.prepare('INSERT INTO collab_browser_keys(topic_id,role,runner_hash,runner_until) VALUES(?,?,?,?) ON CONFLICT(topic_id,role) DO UPDATE SET runner_hash=excluded.runner_hash,runner_until=excluded.runner_until')
      .bind(id,role,input.hash,now+SESSION_LIFE).run();
    return json({ok:true,expires_at:now+SESSION_LIFE});
  }
  const code=makeKey();
  await DB.prepare('INSERT INTO collab_browser_keys(topic_id,role,invite_hash,invite_until) VALUES(?,?,?,?) ON CONFLICT(topic_id,role) DO UPDATE SET invite_hash=excluded.invite_hash,invite_until=excluded.invite_until')
    .bind(id,role,await sha256(code),now+INVITE_LIFE).run();
  return json({code, expires_at:now+INVITE_LIFE});
}

