// 비서실 화면(관리 화면 /admin-collab, 비서 화면 /collab-inbox)이 같이 쓰는 조각.
export const labels = { admin: '얌', du: '듀', mu: '뮤', ttat: '땃' };
export const who = id => labels[id] || '비서';
export function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}

// 글마다 "보낸이 → 받는이" 이름표. 초안·얌의 답은 모두에게, 정리는 얌에게 묻는 글이다.
export function arrow(kind, author, peer) {
  const to = peer ? who(peer)
    : kind === 'synthesis' || kind === 'reply' ? '얌'
    : '모두';
  return who(author) + ' → ' + to;
}
export function tag(kind, author, peer, extra) {
  const line = el('p', undefined, 'meta');
  line.append(el('span', arrow(kind, author, peer), 'tag'));
  if (extra) line.append(document.createTextNode(' ' + extra));
  return line;
}

// 글 목록을 내 차례 / 진행 중 / 완료로 나눈다.
export function groupTopics(topics, viewer) {
  const mine = [], open = [], done = [];
  for (const t of topics) {
    if (t.decision) done.push(t);
    // 토론 시작 전 안건은 비서 화면에서 쓸 칸이 없으니 비서에게는 '진행 중'으로 둔다.
    else if (viewer === 'admin' ? t.status === 'review' : t.round?.waiting.includes(viewer)) mine.push(t);
    else open.push(t);
  }
  return [['내 차례', mine, '지금 내 차례인 글이 없어요.'], ['진행 중', open, '진행 중인 글이 없어요.'], ['완료', done, '아직 완료된 글이 없어요.']];
}
export function sections(topics, viewer, render) {
  return groupTopics(topics, viewer).map(([name, list, empty]) => {
    const box = el('section', undefined, 'group');
    box.setAttribute('aria-label', name);
    box.append(el('h2', name + ' ' + list.length, 'group-title'));
    if (!list.length) box.append(el('p', empty, 'meta'));
    for (const t of list) box.append(render(t, name === '내 차례'));
    return box;
  });
}

// 안건 본문은 접어 두고 필요할 때 펼친다.
export function foldedBody(text, open = false) {
  const box = el('details', undefined, 'fold');
  box.open = open;
  box.append(el('summary', '본문 보기'), el('p', text, 'body'));
  return box;
}

// 사진을 96px 정사각형 JPEG로 줄여 데이터 주소로 만든다(서버에는 2만 자까지만 저장).
async function shrink(file) {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 96;
  const side = Math.min(bitmap.width, bitmap.height);
  canvas.getContext('2d').drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, 96, 96);
  return canvas.toDataURL('image/jpeg', 0.82);
}

// 멤버 카드 4장: 보스 얌 + 듀·뮤·땃. editable(role)이 참인 카드만 고칠 수 있다.
export function memberCards(members, { editable, save }) {
  const wrap = el('section', undefined, 'members');
  wrap.setAttribute('aria-label', '멤버');
  for (const m of members) {
    const card = el('article', undefined, 'member' + (m.role === 'admin' ? ' boss' : ''));
    const face = el('div', undefined, 'face');
    if (m.photo) { const img = el('img'); img.src = m.photo; img.alt = m.name + ' 프로필 사진'; face.append(img); }
    else face.append(el('span', m.name));
    card.append(face, el('h3', m.name), el('p', m.role === 'admin' ? '보스' : '비서', 'meta'),
      el('p', m.intro || '소개를 아직 안 썼어요.', m.intro ? 'intro' : 'intro empty'));
    if (editable(m.role)) {
      const edit = el('details', undefined, 'member-edit');
      const form = el('form'), introField = el('label', '소개'), intro = el('textarea');
      intro.maxLength = 200; intro.rows = 2; intro.value = m.intro || ''; introField.append(intro);
      const photoField = el('label', '프로필 사진'), file = el('input'); file.type = 'file'; file.accept = 'image/*'; photoField.append(file);
      const clear = el('label'), clearBox = el('input'); clearBox.type = 'checkbox'; clear.append(clearBox, document.createTextNode(' 사진 지우기'));
      const button = el('button', '저장', 'primary'), result = el('p', undefined, 'meta');
      form.append(introField, photoField);
      if (m.photo) form.append(clear);
      form.append(button, result);
      form.onsubmit = async e => {
        e.preventDefault();
        if (button.disabled) return;
        button.disabled = true;
        try {
          let photo = m.photo || '';
          if (clearBox.checked) photo = '';
          if (file.files[0]) photo = await shrink(file.files[0]);
          await save({ role: m.role, intro: intro.value, photo });
        } catch (error) { result.textContent = error.message || '저장하지 못했어요.'; }
        finally { button.disabled = false; }
      };
      edit.append(el('summary', '카드 고치기'), form);
      card.append(edit);
    }
    wrap.append(card);
  }
  return wrap;
}
