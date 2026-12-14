// 비서가 협업함에 들어오는 방법.
//   1) 비서 고정 연결(권장): 비서마다 한 번만 연결 링크를 열면, 그 브라우저가 참가한 모든 안건에 계속 들어온다.
//      1년 동안 유지되고, 쓸 때마다(하루에 한 번) 다시 1년으로 늘어난다. 쓰는 동안은 끊기지 않는다.
//      관리 화면에서 언제든 끊을 수 있다.
//   2) 안건 하나짜리 연결(예전 파일럿 방식): 30분짜리 링크, 3일 세션, 예약 실행용 검증값.
import { json, sha256 } from './_lib.js';
import { AGENTS, agentNames } from '../../collab-roster.mjs';
const NAME = '__Secure-aanah_collab_turn';
const AGENT_NAME = '__Secure-aanah_collab_agent';
const AGENT_INVITE_LIFE = 24 * 3600 * 1000;
const AGENT_SESSION_LIFE = 365 * 86400 * 1000;
const AGENT_RENEW_BELOW = 364 * 86400 * 1000;
const ROLES = AGENTS;
const COOKIE_PATH = '/api/admin/collab';
const INVITE_LIFE = 30 * 60 * 1000;
const SESSION_LIFE = 3 * 86400 * 1000;
const keyOk = v => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const makeKey = () => Array.from(crypto.getRandomValues(new Uint8Array(32)), x=>x.toString(16).padStart(2,'0')).join('');
const fail = (message,status=400) => json({error:message},status);
export const accessSchema = [
  "CREATE TABLE IF NOT EXISTS collab_agent_invites(invite_hash TEXT PRIMARY KEY, role TEXT NOT NULL, until INTEGER NOT NULL) WITHOUT ROWID",
  "CREATE TABLE IF NOT EXISTS collab_agent_sessions(session_hash TEXT PRIMARY KEY, role TEXT NOT NULL, created_at INTEGER NOT NULL, until INTEGER NOT NULL, last_seen INTEGER) WITHOUT ROWID",
  "CREATE TABLE IF NOT EXISTS collab_browser_keys(topic_id INTEGER NOT NULL REFERENCES collab_topics(id), role TEXT NOT NULL, invite_hash TEXT UNIQUE, invite_until INTEGER, session_hash TEXT UNIQUE, session_until INTEGER, runner_hash TEXT UNIQUE, runner_until INTEGER, PRIMARY KEY(topic_id,role)) WITHOUT ROWID",
];

function cookieValue(request, name) {
  const values=(request.headers.get('cookie')||'').split(';').map(part=>part.trim())
    .filter(part=>part.startsWith(name+'=')).map(part=>part.slice(name.length+1));
  return values.length===1 && keyOk(values[0]) ? values[0] : null;
}
const agentCookie = (token, life) => AGENT_NAME+'='+token+'; Path='+COOKIE_PATH+'; Max-Age='+Math.floor(life/1000)+'; Secure; HttpOnly; SameSite=Strict';

// 브라우저 세션 확인. 안건 하나짜리 세션이면 topic_id가, 고정 연결이면 topic_id=null이 돌아온다.
// 고정 연결이 곧 끝나면 renew에 새 쿠키 값을 담아 돌려준다(호출한 쪽이 응답에 붙인다).
export async function browserActor(request, DB, now=Date.now()) {
  if (!DB) return null;
  try {
    const topicKey=cookieValue(request,NAME);
    if (topicKey) {
      const row=await DB.prepare('SELECT topic_id,role FROM collab_browser_keys WHERE session_hash=? AND session_until>?').bind(await sha256(topicKey),now).first();
      if (row) return row;
    }
    const agentKey=cookieValue(request,AGENT_NAME);
    if (!agentKey) return null;
    const hash=await sha256(agentKey);
    const row=await DB.prepare('SELECT role,until FROM collab_agent_sessions WHERE session_hash=? AND until>?').bind(hash,now).first();
    if (!row) return null;
    let renew=null;
    if (row.until-now<AGENT_RENEW_BELOW) {
      await DB.prepare('UPDATE collab_agent_sessions SET until=?, last_seen=? WHERE session_hash=?').bind(now+AGENT_SESSION_LIFE,now,hash).run();
      renew=agentCookie(agentKey,AGENT_SESSION_LIFE);
    } else {
      await DB.prepare('UPDATE collab_agent_sessions SET last_seen=? WHERE session_hash=?').bind(now,hash).run();
    }
    return { topic_id:null, role:row.role, renew };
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
  // 고정 연결 링크인지 먼저 본다.
  try {
    const agent=await DB.prepare('DELETE FROM collab_agent_invites WHERE invite_hash=? AND until>? RETURNING role').bind(inviteHash,now).first();
    if (agent) {
      await DB.prepare('INSERT INTO collab_agent_sessions(session_hash,role,created_at,until,last_seen) VALUES(?,?,?,?,?)').bind(hash,agent.role,now,now+AGENT_SESSION_LIFE,now).run();
      const res=json({viewer:agent.role,scope:'agent'});
      res.headers.append('Set-Cookie',agentCookie(token,AGENT_SESSION_LIFE));
      return res;
    }
  } catch { return fail('연결을 완료하지 못했어요.',503); }
  let redeemed;
  try {
    redeemed=await DB.prepare("UPDATE collab_browser_keys SET invite_hash=NULL, invite_until=NULL, session_hash=?, session_until=? WHERE invite_hash=? AND invite_until>? AND EXISTS (SELECT 1 FROM collab_topics t WHERE t.id=topic_id AND t.decision IS NULL) AND NOT EXISTS (SELECT 1 FROM collab_trash x WHERE x.topic_id=collab_browser_keys.topic_id) RETURNING role,topic_id").bind(hash,now+SESSION_LIFE,inviteHash,now).first();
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


// 비서 고정 연결 관리(관리자 전용).
export async function manageAgent(DB,input,now=Date.now()){
  const { role, action }=input;
  if(!ROLES.includes(role)) return fail(agentNames(', ')+' 중에서 골라주세요.');
  if(action==='agent-revoke'){
    await DB.batch([
      DB.prepare('DELETE FROM collab_agent_sessions WHERE role=?').bind(role),
      DB.prepare('DELETE FROM collab_agent_invites WHERE role=?').bind(role),
    ]);
    return json({ok:true});
  }
  const code=makeKey();
  await DB.batch([
    // 쓰지 않은 예전 링크는 지우고 새 링크 하나만 남긴다. 이미 연결된 브라우저는 그대로 둔다.
    DB.prepare('DELETE FROM collab_agent_invites WHERE role=? OR until<=?').bind(role,now),
    DB.prepare('INSERT INTO collab_agent_invites(invite_hash,role,until) VALUES(?,?,?)').bind(await sha256(code),role,now+AGENT_INVITE_LIFE),
  ]);
  return json({code,expires_at:now+AGENT_INVITE_LIFE});
}
export async function agentSummary(DB,now=Date.now()){
  const { results }=await DB.prepare('SELECT role,COUNT(*) AS sessions,MAX(last_seen) AS last_seen FROM collab_agent_sessions WHERE until>? GROUP BY role').bind(now).all();
  const out={};
  for(const role of ROLES) out[role]={sessions:0,last_seen:null};
  for(const r of results) if(out[r.role]) out[r.role]={sessions:r.sessions,last_seen:r.last_seen};
  return out;
}
