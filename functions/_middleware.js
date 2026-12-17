// aanah.fyi/<경로>/ 로 들어온 요청을 GitHub Pages(ramzthunder.github.io)에서 가져와 보여준다.
// 주소창은 aanah.fyi 그대로 유지된다. 실행 범위는 _routes.json에서 정한다.
// 새 도구를 연결하려면 PREFIXES와 _routes.json 두 곳에 경로를 추가하면 된다.

import { accessEnabled, validOwner } from './api/_owner-access.js';

const UPSTREAM = 'https://ramzthunder.github.io';
const PREFIXES = ['/forClass', '/dida-releases'];

// 하단에 "아나!에서 다른 도구 보기" 링크를 붙일 페이지. 화면을 꽉 채우는 채점 도구·돌림판은 레이아웃이 깨져서 뺐다.
// 값이 'footer'면 페이지에 이미 있는 하단 줄(footer .wrap) 끝에 이어 붙이고, 'body'면 본문 맨 아래에 한 줄 추가한다.
// tool은 의견 보내기(/request)에서 미리 선택될 도구 이름(index.html의 도구 이름과 같게 쓴다).
const FORCLASS = '평가 도구 모음';
const AANAH_LINK_PAGES = {
  '/forClass/': { spot: 'footer', tool: FORCLASS },
  '/forClass/index.html': { spot: 'footer', tool: FORCLASS },
  '/forClass/privacy.html': { spot: 'body', tool: FORCLASS },
  '/forClass/terms.html': { spot: 'body', tool: FORCLASS },
  '/jjirashy/jjirasi_sticker_maker.html': { spot: 'body', tool: '찌라시 스티커 생성기' },
  // Pages가 .html 주소를 확장자 없는 주소로 넘기므로 실제로는 이 주소로 열린다.
  '/jjirashy/jjirasi_sticker_maker': { spot: 'body', tool: '찌라시 스티커 생성기' },
  '/dida-releases/': { spot: 'body', tool: '디다' },
  '/dida-releases/index.html': { spot: 'body', tool: '디다' },
  '/dida-releases/privacy.html': { spot: 'body', tool: '디다' },
  '/dida-releases/terms.html': { spot: 'body', tool: '디다' },
};
function feedbackLink(tool, style) {
  const href = `/request?tool=${encodeURIComponent(tool)}`;
  return `<a href="${href}" target="_blank" rel="noopener" style="${style}">의견 보내기</a>`;
}
function footerLinks(tool) {
  return ' · <a href="/" style="text-decoration:underline">아나!에서 다른 도구 보기</a>'
    + ' · ' + feedbackLink(tool, 'text-decoration:underline');
}
function bodyLinks(tool) {
  const a = 'color:inherit;text-decoration:underline';
  return '<div style="margin:40px auto 28px;padding:0 16px;text-align:center;font:13px/1.6 system-ui,-apple-system,\'Apple SD Gothic Neo\',\'Malgun Gothic\',sans-serif;color:#8a94a6">'
    + `<a href="/" style="${a}">아나!에서 다른 도구 보기 →</a> · ${feedbackLink(tool, a)}</div>`;
}

// 화면마다 오른쪽 아래에 따라다니는 「의견 보내기」 버튼을 붙인다. 휴대폰(좁은 화면)에서는 떠 있지 않고 본문 맨 아래에 놓는다.
// 주소 → 의견 보내기에서 미리 선택될 도구 이름(index.html의 도구 이름과 같게 쓴다). 없으면 경로 앞부분으로 정한다.
const FEEDBACK_TOOLS = {
  '/forClass/omr-grader': 'OMR 서술형 채점 도구',
  '/forClass/argument-writing-grader': '글쓰기 채점표',
  '/forClass/logical-speaking-grader': '말하기 채점표',
  '/forClass/논리적인 말하기 수행평가 돌려돌려돌림판': '발표 순서 돌림판',
};
function feedbackToolFor(pathname) {
  let path = pathname;
  try { path = decodeURIComponent(pathname); } catch {}
  path = path.replace(/\.html$/, '');
  if (FEEDBACK_TOOLS[path]) return FEEDBACK_TOOLS[path];
  if (path.startsWith('/forClass')) return FORCLASS;
  if (path.startsWith('/dida-releases')) return '디다';
  if (path.startsWith('/jjirashy')) return '찌라시 스티커 생성기';
  return '';
}
// 화면(HTML)일 수 있는 주소: 끝이 / 이거나 .html 이거나 확장자가 없다.
const isPagePath = pathname => /(\/|\.html|\/[^./]+)$/.test(pathname);
// 화면 전체를 쓰는 채점 도구는 휴대폰에서 본문 맨 아래가 보이지 않는다. OMR 채점 도구는 「메뉴」에 같은 링크를 따로 두었다.
function floatingFeedback(tool) {
  const href = `/request?tool=${encodeURIComponent(tool)}`;
  const mobile = 'position:static;display:flex;width:max-content;margin:28px auto 24px;box-shadow:none';
  return '<style>'
    + '.aanah-fb{position:fixed;right:18px;bottom:18px;z-index:70;display:inline-flex;align-items:center;gap:6px;padding:10px 15px;border:1px solid #245a9f;border-radius:999px;background:#245a9f;color:#fff!important;font:800 14px/1.2 system-ui,-apple-system,"Apple SD Gothic Neo","Malgun Gothic",sans-serif;text-decoration:none!important;letter-spacing:0;box-shadow:0 8px 22px rgba(36,90,159,.28);opacity:.94;transition:background .15s,transform .15s,opacity .15s}'
    + '.aanah-fb:hover{opacity:1;background:#1d4c88;transform:translateY(-1px)}'
    + `@media (max-width:640px){.aanah-fb{${mobile}}}`
    + '@media print{.aanah-fb{display:none!important}}'
    + '</style>'
    + `<a class="aanah-fb" href="${href}" target="_blank" rel="noopener" title="아나!에 의견 보내기"><span aria-hidden="true">💬</span><span>의견 보내기</span></a>`;
}

const PASS_REQUEST_HEADERS = ['accept', 'accept-language', 'if-none-match', 'if-modified-since', 'range'];
const DROP_RESPONSE_HEADERS = ['set-cookie', 'via', 'x-github-request-id', 'x-fastly-request-id', 'x-served-by', 'x-cache', 'x-cache-hits', 'x-timer', 'x-proxy-cache'];

// 저장소에만 두는 내부 문서. 사이트에서는 없는 페이지처럼 404로 답한다. 숨길 파일은 _routes.json include에도 추가한다.
const HIDDEN_PATHS = ['/HANDOFF.md'];

export async function onRequest({ request, env, next }) {
  const url = new URL(request.url);
  if (HIDDEN_PATHS.some(path => url.pathname.toLowerCase() === path.toLowerCase())) {
    return new Response('Not Found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' } });
  }
  if (/^\/admin(?:-collab)?(?:\.html|\/)?$/.test(url.pathname) && accessEnabled(env, request)) {
    if (!(await validOwner(request, env))) return new Response('관리자 Google 로그인이 필요해요.', { status: 403, headers: { 'cache-control': 'no-store', 'content-type': 'text/plain; charset=utf-8' } });
    const page = await next();
    const response = new Response(page.body, page);
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  }
  const matched = PREFIXES.some(p => url.pathname === p || url.pathname.startsWith(p + '/'));
  const localSticker = /^\/jjirashy\/jjirasi_sticker_maker(\.html)?$/.test(url.pathname);
  if (!matched && !localSticker) return next();

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
  }

  const spot = AANAH_LINK_PAGES[url.pathname];
  const fbTool = isPagePath(url.pathname) ? feedbackToolFor(url.pathname) : '';
  const rewrite = Boolean(spot || fbTool);
  const headers = new Headers();
  for (const name of PASS_REQUEST_HEADERS) {
    // 링크를 붙이는 페이지는 브라우저 캐시 확인(304)을 넘기지 않는다. 넘기면 링크 없는 옛 사본이 계속 쓰인다.
    if (rewrite && (name === 'if-none-match' || name === 'if-modified-since' || name === 'range')) continue;
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }

  let upstream;
  try {
    upstream = localSticker ? await next() : await fetch(UPSTREAM + url.pathname + url.search, { method: request.method, headers, redirect: 'manual' });
  } catch {
    return new Response('잠시 연결이 안 됩니다. 조금 뒤 새로고침해 주세요.', { status: 502, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  }

  const response = new Response(upstream.body, upstream);
  for (const name of DROP_RESPONSE_HEADERS) response.headers.delete(name);

  // GitHub Pages가 /forClass → /forClass/ 처럼 넘길 때 주소가 github.io로 바뀌지 않게 한다.
  const location = response.headers.get('location');
  if (location) {
    const target = new URL(location, UPSTREAM);
    if (target.origin === UPSTREAM) response.headers.set('location', target.pathname + target.search + target.hash);
  }

  if (rewrite && response.status === 200 && (response.headers.get('content-type') || '').includes('text/html')) {
    response.headers.delete('etag');
    response.headers.delete('last-modified');
    response.headers.delete('content-length');
    let done = !spot;
    const rewriter = new HTMLRewriter();
    if (spot?.spot === 'footer') {
      rewriter.on('footer .wrap', { element(el) { if (!done) { el.append(footerLinks(spot.tool), { html: true }); done = true; } } });
    }
    // footer를 못 찾았거나 'body'면 본문 맨 아래에 붙인다.
    rewriter.on('body', { element(el) { el.onEndTag(end => {
      if (!done) { end.before(bodyLinks(spot.tool), { html: true }); done = true; }
      if (fbTool) end.before(floatingFeedback(fbTool), { html: true });
    }); } });
    return rewriter.transform(response);
  }
  return response;
}
