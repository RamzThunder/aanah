export function installPlatform({ userAgent = '', platform = '', maxTouchPoints = 0 } = {}) {
  if (/iPhone|iPad|iPod/i.test(userAgent) || (platform === 'MacIntel' && maxTouchPoints > 1)) return 'ios';
  return /Android/i.test(userAgent) ? 'android' : 'desktop';
}

export function installHelpMode(nav, standalone) {
  if (standalone) return 'hidden';
  const platform = installPlatform(nav);
  if (platform === 'desktop') return 'hidden';
  if (/KAKAOTALK|NAVER\(inapp|Instagram|FBAN|FBAV|Line\//i.test(nav.userAgent || '')) return 'in-app';
  if (platform === 'ios' && /CriOS|FxiOS|EdgiOS|DuckDuckGo|OPiOS/i.test(nav.userAgent || '')) return 'other-ios';
  if (platform === 'android' && /SamsungBrowser/i.test(nav.userAgent || '')) return 'samsung';
  return platform;
}

export function setupHomeInstall(win, doc) {
  const panel = doc.querySelector('[data-home-install]');
  if (!panel) return;
  const button = panel.querySelector('[data-install-action]');
  const help = [...panel.querySelectorAll('[data-install-help]')];
  const display = win.matchMedia('(display-mode: standalone)');
  let prompt = null;
  function render() {
    const mode = installHelpMode(win.navigator, display.matches || win.navigator.standalone === true);
    panel.hidden = mode === 'hidden';
    help.forEach(item => { item.hidden = item.dataset.installHelp !== mode; });
    button.hidden = mode !== 'android' && mode !== 'samsung' || !prompt;
  }
  win.addEventListener('beforeinstallprompt', event => {
    if (!['android','samsung'].includes(installHelpMode(win.navigator, display.matches))) return;
    event.preventDefault();
    prompt = event;
    render();
  });
  button.addEventListener('click', async () => {
    const current = prompt;
    if (!current) return;
    prompt = null;
    render(); // The manual steps stay available if the browser declines or fails.
    try { await current.prompt(); } catch { /* Use the browser's menu instead. */ }
  });
  win.addEventListener('appinstalled', () => { prompt = null; render(); });
  display.addEventListener?.('change', render);
  render();
}

if (typeof window !== 'undefined') setupHomeInstall(window, document);
