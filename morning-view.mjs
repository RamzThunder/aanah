// 아침자료함 보기용 화면(/morning-view). 연결은 자료함(/morning)과 같다(morning-conn.mjs).
import { createMorningView } from '/morning-view-ui.mjs';
import { KEY, morningConnection } from '/morning-conn.mjs';

const $ = id => document.getElementById(id);
const conn = morningConnection({ onSignin: showSignin });

function showSignin() {
  $('view').hidden = true;
  $('player').hidden = true;
  $('signin').hidden = false;
  $('login').hidden = conn.mode !== 'password';
  if (conn.mode === 'password') sessionStorage.removeItem(KEY);
}

const view = createMorningView({ root: $('view'), player: $('player'), api: conn.api, audio: conn.audio });

async function open() {
  await view.refresh();
  if (conn.connected()) { $('view').hidden = false; $('player').hidden = false; $('login').hidden = true; $('signin').hidden = true; $('notice').textContent = ''; }
}

$('login').addEventListener('submit', event => {
  event.preventDefault();
  sessionStorage.setItem(KEY, new FormData(event.target).get('key'));
  event.target.reset();
  void open();
});
addEventListener('hashchange', () => void view.reopen());
// 폰에서 다른 앱에 갔다 돌아오면 새로 받아 온다(듣는 중에는 그대로).
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && conn.connected() && !view.playing()) void view.refresh(); });

conn.init().finally(() => void open());
