// 아침자료함 따로 주소(/morning, 2026-12-17 대표님: 비서실 방 줄은 3개로 두고 아침자료함은 폰에 저장해 둘 주소로 따로).
// 연결(대표님 Google 로그인 → 비서 연결)은 morning-conn.mjs. 둘 다 안 되면 비서실에서 로그인·연결하라는 안내를 보여 준다.
// 보기용 화면(카드·음성)은 따로 /morning-view.
// 2026-12-17 뮤 2차 요청(대표님께는 보기용이 메인): 대표님 계정으로 열면 /morning-view로 넘긴다.
// 원자료를 볼 때는 /morning?raw(보기용 화면 위 「자료함」 링크). 비서는 그대로 자료함.
import { createMorning } from '/morning-ui.mjs';
import { KEY, morningConnection } from '/morning-conn.mjs';

const $ = id => document.getElementById(id);
const notice = text => { $('notice').textContent = text; };
const conn = morningConnection({ onSignin: showSignin });

function showSignin() {
  $('morningview').hidden = true;
  $('signin').hidden = false;
  // 비밀번호 방식이면 대표님은 여기서 바로 비밀번호를 넣는다(틀린 비밀번호는 지운다).
  $('login').hidden = conn.mode !== 'password';
  if (conn.mode === 'password') sessionStorage.removeItem(KEY);
}

const morning = createMorning({ root: $('morningview'), api: conn.api, upload: conn.upload, getViewer: conn.getViewer });

async function open() {
  $('refresh').disabled = true;
  try {
    await morning.refresh();
    if (conn.connected() && conn.getViewer() === 'admin' && !new URLSearchParams(location.search).has('raw')) {
      location.replace('/morning-view' + location.hash);
      return;
    }
    if (conn.connected()) { $('morningview').hidden = false; $('login').hidden = true; $('signin').hidden = true; notice(''); }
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
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && conn.connected()) void morning.refresh(); });

conn.init().finally(() => void open());
