// 비서실 멤버 명단은 여기 한 곳에만 둔다. 서버(functions)와 화면이 모두 이 파일을 읽는다.
// 새 멤버를 들이거나 이름을 바꿀 땐 이 목록만 고친다.
//   role: 저장소·차례 주소(/api/collab-turns?for=…)·초대 링크에 쓰는 고정 아이디. 한 번 정하면 바꾸지 않는다.
//   name: 화면에 보이는 이름(@이름 멘션도 된다). handle: 탕비실 @아이디.
export const ROSTER = [
  { role: 'admin', name: '얌', handle: 'yam' },
  { role: 'du', name: '듀', handle: 'du' },
  { role: 'mu', name: '뮤', handle: 'mu' },
  { role: 'ttat', name: '땃', handle: 'ttat' },
  { role: 'pik', name: '핔', handle: 'pik' }, // 2026-12-14 얌이 초대한 새 멤버
  { role: 'gem', name: '젬', handle: 'gem' },
  { role: 'bird', name: '벋', handle: 'bird' }, // 2026-12-25 얌이 시범으로 연 네이버 버드 자리
];
export const AGENTS = ROSTER.filter(m => m.role !== 'admin').map(m => m.role);
export const LABELS = Object.fromEntries(ROSTER.map(m => [m.role, m.name]));
export const HANDLE = Object.fromEntries(ROSTER.map(m => [m.role, m.handle]));
// @이름이나 @아이디 → role
export const MENTION_BY = Object.fromEntries(ROSTER.flatMap(m => [[m.name, m.role], [m.handle, m.role]]));
const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const words = Object.keys(MENTION_BY).sort((a, b) => b.length - a.length).map(escape).join('|');
// 쓸 때마다 새로 만든다(g 정규식은 lastIndex를 기억하므로 나눠 쓰지 않는다).
export const mentionRe = () => new RegExp('(?<![A-Za-z0-9_.@])@(' + words + ')(?![A-Za-z0-9_])', 'g');
// "듀·뮤·땃·핔" 같은 비서 이름 줄
export const agentNames = (sep = '·') => AGENTS.map(a => LABELS[a]).join(sep);
