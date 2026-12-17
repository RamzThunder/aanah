// 아침자료함 연결(자료함 /morning 과 보기용 /morning-view 가 같이 쓴다).
// 연결은 비서실과 같다:
//   1) 대표님(Google 로그인 방식): /api/owner/collab?morning=1
//   2) 비서: 비서실에서 연결해 둔 쿠키(또는 비밀번호 방식일 때 이 탭에 넣은 관리자 비밀번호)로 /api/admin/collab?morning=1
// 운영에서는 /admin* 주소(admin-login.mjs 포함)가 Google 로그인(Access) 뒤에 있어서 여기서 불러오면 막힌다.
// 그래서 admin-login.mjs와 같은 일을 여기 따로 둔다(세션 저장 키 이름은 같게).
export const KEY = 'aanah-admin-key';
const adminHeaders = () => { const token = sessionStorage.getItem(KEY); return token ? { authorization: 'Bearer ' + token } : {}; };

export async function ownerLoginMode() {
  const res = await fetch('/api/owner/session', { cache: 'no-store', redirect: 'manual' });
  if (res.type === 'opaqueredirect') return 'access'; // 운영: Google 로그인 전이면 이 주소도 로그인 쪽으로 돌려보낸다
  const data = await res.json().catch(() => null);
  if (!res.ok || !['access', 'password'].includes(data?.mode)) throw new Error('로그인 방식을 확인하지 못했어요.');
  return data.mode;
}

// onSignin: 로그인이 필요할 때 부른다(화면이 안내를 띄운다).
export function morningConnection({ onSignin }) {
  let path = null, viewer = null, mode = 'password';

  async function raw(target, { body, params = '', type } = {}) {
    const res = await fetch(target + '?morning=1' + params, {
      method: body ? 'POST' : 'GET', credentials: 'same-origin', cache: 'no-store', redirect: 'manual',
      headers: { ...(target === '/api/admin/collab' && adminHeaders()), ...(body && { 'content-type': type || 'application/json' }) },
      body: body ? (type ? body : JSON.stringify(body)) : undefined,
    });
    // Google 로그인이 끊기면 로그인 화면으로 넘기려는 응답(opaqueredirect)이 온다.
    if (res.type === 'opaqueredirect' || res.status === 0) throw Object.assign(new Error('로그인이 필요해요.'), { status: 401 });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw Object.assign(new Error(data.error || '아침자료함을 열지 못했어요.'), { status: res.status });
    }
    return res;
  }

  // 처음 한 번 어느 길로 열리는지 찾는다(Google 로그인 방식이면 대표님 → 비서 연결 순서).
  async function connect(params) {
    const tries = [...(mode === 'access' ? ['/api/owner/collab'] : []), '/api/admin/collab'];
    let last;
    for (const target of tries) {
      try { const data = await (await raw(target, { params })).json(); path = target; return data; }
      catch (error) { last = error; if (error.status !== 401 && error.status !== 403) throw error; }
    }
    throw last;
  }

  const guard = async run => {
    try { return await run(); }
    catch (error) {
      if (error.status === 401 || error.status === 403) { path = null; onSignin?.(); }
      throw error;
    }
  };

  // JSON 주고받기(자료 읽기·쓰기).
  async function api(body, params = '') {
    return guard(async () => {
      const data = path ? await (await raw(path, { body, params })).json() : await connect(params);
      viewer = data.viewer || viewer;
      return data;
    });
  }

  // 음성 파일 받기 → Blob.
  const audio = (date, part) => guard(async () => (await raw(path || '/api/admin/collab', { params: '&audio=' + part + '&date=' + date })).blob());
  // 음성 파일 올리기(뮤): 본문은 mp3 그대로.
  const upload = (date, part, file) => guard(async () => (await raw(path || '/api/admin/collab', { params: '&audio=' + part + '&date=' + date, body: file, type: 'audio/mpeg' })).json());

  return {
    api, audio, upload,
    getViewer: () => viewer,
    connected: () => Boolean(path),
    get mode() { return mode; },
    init: () => ownerLoginMode().then(m => { mode = m; }).catch(() => {}),
  };
}
