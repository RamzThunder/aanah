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
  const button = doc.querySelector('[data-home-install]');
  const hint = doc.querySelector('[data-install-hint]');
  const safariGuide = doc.querySelector('[data-safari-install-guide]');
  if (!button || !hint || !safariGuide) return;
  const help = [...hint.querySelectorAll('[data-install-help]')];
  const display = win.matchMedia('(display-mode: standalone)');
  const mode = () => installHelpMode(win.navigator, display.matches || win.navigator.standalone === true);
  let prompt = null;
  let busy = false;
  function showHelp(show) {
    const safari = mode() === 'ios';
    hint.hidden = !show || safari;
    safariGuide.hidden = !show || !safari;
    button.setAttribute('aria-expanded', String(show));
  }
  function render() {
    const current = mode();
    button.hidden = current === 'hidden';
    button.setAttribute('aria-controls', current === 'ios' ? 'safariInstallGuide' : 'homeInstallHint');
    help.forEach(item => { item.hidden = item.dataset.installHelp !== current; });
    if (button.hidden) showHelp(false);
  }
  win.addEventListener('beforeinstallprompt', event => {
    if (!['android','samsung'].includes(mode())) return;
    event.preventDefault();
    prompt = event;
  });
  button.addEventListener('click', async () => {
    if (busy || mode() === 'hidden') return;
    if (!['android','samsung'].includes(mode())) {
      // Safari's browser toolbar can add this page; the Web Share sheet cannot.
      showHelp((mode() === 'ios' ? safariGuide : hint).hidden);
      return;
    }
    const current = prompt;
    prompt = null;
    busy = true;
    showHelp(false);
    try {
      if (current) {
        await current.prompt();
      } else if (typeof win.navigator.share === 'function') {
        // Do not await before calling: request must keep the user's tap activation.
        await win.navigator.share({ title: '아나!', url: new URL('/',win.location.href).href });
      } else {
        showHelp(true);
      }
    } catch {
      // Browser-controlled actions include cancellation; the manual path stays available.
      showHelp(true);
    } finally {
      busy = false;
    }
  });
  for (const panel of [hint, safariGuide]) {
    panel.querySelector('[data-install-dismiss]').addEventListener('click', () => {
      showHelp(false);
      button.focus();
    });
  }
  win.addEventListener('appinstalled', () => { prompt = null; showHelp(false); render(); });
  display.addEventListener?.('change', render);
  render();
}

if (typeof window !== 'undefined') setupHomeInstall(window, document);
