// 아침자료함 따로 주소(/morning, 2026-12-17 대표님: 비서실 방 줄은 3개로 두고 아침자료함은 폰에 저장해 둘 주소로 따로).
// 연결은 비서실과 같다:
//   1) 대표님(Google 로그인 방식): /api/owner/collab?morning=1
//   2) 비서: 비서실에서 연결해 둔 쿠키(또는 비밀번호 방식일 때 이 탭에 넣은 관리자 비밀번호)로 /api/admin/collab?morning=1
//   둘 다 안 되면 비서실에서 로그인·연결하라는 안내를 보여 준다.
import { createMorning } from '/morning-ui.mjs';

// 운영에서는 /admin* 주소(admin-login.mjs 포함)가 Google 로그인(Access) 뒤에 있어서 여기서 불러오면 막힌다.
// 그래서 admin-login.mjs와 같은 일을 여기 따로 둔다(세션 저장 키 이름은 같게).
const KEY = 'aanah-admin-key';
const adminHeaders = () => { const token = sessionStorage.getItem(KEY); return token ? { authorization: 'Bearer ' + token } : {}; };
async function ownerLoginMode() {
  const res = await fetch('/api/owner/session', { cache: 'no-store', redirect: 'manual' });
  if (res.type === 'opaqueredirect') return 'access'; // 운영: Google 로그인 전이면 이 주소도 로그인 쪽으로 돌려보낸다
  const data = await res.json().catch(() => null);
  if (!res.ok || !['access', 'password'].includes(data?.mode)) throw new Error('로그인 방식을 확인하지 못했어요.');
  return data.mode;
}
const $ = id => document.getElementById(id);
const notice = text => { $('notice').textContent = text; };
let path = null, viewer = null, mode = 'password';

async function call(target, body, params = '') {
  const res = await fetch(target + '?morning=1' + params, {
    method: body ? 'POST' : 'GET', credentials: 'same-origin', cache: 'no-store', redirect: 'manual',
    headers: { ...(target === '/api/admin/collab' && adminHeaders()), ...(body && { 'content-type': 'application/json' }) },
    body: body ? JSON.stringify(body) : undefined,
  });
  // Google 로그인이 끊기면 로그인 화면으로 넘기려는 응답(opaqueredirect)이 온다.
  if (res.type === 'opaqueredirect' || res.status === 0) throw Object.assign(new Error('로그인이 필요해요.'), { status: 401 });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || '아침자료함을 열지 못했어요.'), { status: res.status });
  return data;
}

// 처음 한 번 어느 길로 열리는지 찾는다(Google 로그인 방식이면 대표님 → 비서 연결 순서).
async function connect(params) {
  const tries = [...(mode === 'access' ? ['/api/owner/collab'] : []), '/api/admin/collab'];
  let last;
  for (const target of tries) {
    try { const data = await call(target, null, params); path = target; return data; }
    catch (error) { last = error; if (error.status !== 401 && error.status !== 403) throw error; }
  }
  throw last;
}

async function api(body, params = '') {
  try {
    const data = path ? await call(path, body, params) : await connect(params);
    viewer = data.viewer || viewer;
    return data;
  } catch (error) {
    if (error.status === 401 || error.status === 403) { path = null; showSignin(); }
    throw error;
  }
}

function showSignin() {
  $('morningview').hidden = true;
  $('signin').hidden = false;
  // 비밀번호 방식이면 대표님은 여기서 바로 비밀번호를 넣는다(틀린 비밀번호는 지운다).
  $('login').hidden = mode !== 'password';
  if (mode === 'password') sessionStorage.removeItem(KEY);
}

const morning = createMorning({ root: $('morningview'), api, getViewer: () => viewer });

async function open() {
  $('refresh').disabled = true;
  try {
    await morning.refresh();
    if (path) { $('morningview').hidden = false; $('login').hidden = true; $('signin').hidden = true; notice(''); }
  } finally { $('refresh').disabled = false; }
}

$('login').addEventListener('submit', event => {
  event.preventDefault();
  sessionStorage.setItem(KEY, new FormData(event.target).get('key'));
  event.target.reset();
  void open();
});
$('refresh').addEventListener('click', () => void open());
addEventListener('hashchange', () => morning.reopen());
// 폰에서 다른 앱에 갔다 돌아오면 새로 받아 온다.
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && path) void morning.refresh(); });

ownerLoginMode().then(m => { mode = m; }).catch(() => {}).finally(() => void open());
