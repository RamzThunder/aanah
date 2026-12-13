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
test('native install is only offered when available and only runs on click', async () => {
  let clicks = 0;
  const handlers = {};
  const button = {addEventListener: (_, fn) => { handlers.click = fn; }};
  const help = ['android','ios'].map(s => ({dataset:{installHelp:s}}));
  const panel = {querySelector:() => button,querySelectorAll:() => help};
  const win = {
    navigator:{userAgent:'Android Chrome'},
    matchMedia:()=>({matches:false}),
    addEventListener:(name,fn)=>{handlers[name]=fn;},
  };
  setupHomeInstall(win,{querySelector:()=>panel});
  assert.equal(panel.hidden,false);
  assert.deepEqual(help.map(h=>h.hidden),[false,true]);
  assert.equal(button.hidden,true);
  let prevented = false;
  handlers.beforeinstallprompt({preventDefault:()=>{prevented=true;},prompt:async()=>{clicks++;}});
  assert.equal(prevented,true);
  assert.equal(button.hidden,false);
  assert.equal(clicks,0);
  await handlers.click();
  assert.equal(clicks,1);
  assert.equal(button.hidden,true);
  assert.equal(help[0].hidden,false);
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
