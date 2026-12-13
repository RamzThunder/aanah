import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { installHelpMode, setupHomeInstall } from './home-install.mjs';

test('picks the mobile browser help and hides help on desktop or when installed', () => {
  assert.equal(installHelpMode({userAgent:'iPhone Version/26 Safari'}, false), 'ios');
  assert.equal(installHelpMode({userAgent:'iPhone CriOS'}, false), 'other-ios');
  assert.equal(installHelpMode({userAgent:'Macintosh',platform:'MacIntel',maxTouchPoints:5}, false), 'ios');
  assert.equal(installHelpMode({userAgent:'Android SamsungBrowser'}, false), 'samsung');
  assert.equal(installHelpMode({userAgent:'Android Chrome'}, false), 'android');
  assert.equal(installHelpMode({userAgent:'Android KAKAOTALK'}, false), 'in-app');
  assert.equal(installHelpMode({userAgent:'Macintosh'}, false), 'hidden');
  assert.equal(installHelpMode({userAgent:'Android Chrome'}, true), 'hidden');
});
function makeView(userAgent, share) {
  const handlers = {};
  const button = { addEventListener:(_, fn)=>{handlers.click=fn;}, setAttribute(){}, focus(){} };
  const close = {addEventListener:(_,fn)=>{handlers.close=fn;}};
  const hint = {hidden:true,querySelector:()=>close,querySelectorAll:()=>[]};
  const safariGuide = {hidden:true,querySelector:()=>close};
  const win = {navigator:{userAgent,share}, location:{href:'https://example.test/?open=x'}, matchMedia:()=>({matches:false}),
    addEventListener:(name,fn)=>{handlers[name]=fn;}};
  setupHomeInstall(win,{querySelector:(q)=>q==='[data-home-install]'?button:q==='[data-safari-install-guide]'?safariGuide:hint});
  return {handlers,button,hint,safariGuide};
}
test('iPhone shows a bottom Safari guide, never opening link sharing', async () => {
  const {handlers,button,hint,safariGuide}=makeView('iPhone Safari', async()=>assert.fail('must not open link sharing'));
  assert.equal(button.hidden,false);
  assert.equal(safariGuide.hidden,true);
  await handlers.click();
  assert.equal(safariGuide.hidden,false);
  assert.equal(hint.hidden,true);
  await handlers.click();
  assert.equal(safariGuide.hidden,true);
  await handlers.click();
  handlers.close();
  assert.equal(safariGuide.hidden,true);
  const html=readFileSync(new URL('./index.html',import.meta.url),'utf8');
  assert.match(html,/safari-install-guide\{position:fixed/);
  assert.match(html,/<\/header>\s*<aside id="safariInstallGuide"/);
  assert.match(html,/aria-label="Safari 페이지 메뉴"[^]*?공유 → 더 보기 → 홈 화면에 추가[^]*?class="safari-guide-arrow"/);
});
test('Android tap prefers install when it is available; unsupported browsers show steps', async () => {
  let prompts = 0;
  const {handlers,hint}=makeView('Android Chrome',async()=>assert.fail('must install instead'));
  let prevented = false;
  handlers.beforeinstallprompt({preventDefault:()=>{prevented=true;},prompt:async()=>{prompts++;}});
  assert.equal(prevented,true);
  assert.equal(prompts,0);
  await handlers.click();
  assert.equal(prompts,1);
  assert.equal(hint.hidden,true);
  const fallback=makeView('Android Chrome',null);
  await fallback.handlers.click();
  assert.equal(fallback.hint.hidden,false);
});
test('share cancellation has a browser-menu fallback',async()=>{
  const {handlers,hint}=makeView('Android Chrome',async()=>{throw new DOMException('cancelled','AbortError');});
  await handlers.click();
  assert.equal(hint.hidden,false);
});
test('site manifest resolves to real PNG assets of the declared sizes', () => {
  const entry = new URL('./site.webmanifest',import.meta.url);
  const manifest = JSON.parse(readFileSync(entry,'utf8'));
  assert.equal(manifest.start_url,'/');
  assert.equal(manifest.scope,'/');
  assert.ok(manifest.icons.some(icon=>icon.purpose==='maskable'));
  for (const icon of manifest.icons) {
    const file=readFileSync(new URL('.'+icon.src,entry));
    assert.equal(file.readUInt32BE(16)+'x'+file.readUInt32BE(20),icon.sizes);
  }
});
