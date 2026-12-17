export const KEY = 'aanah-admin-key';
export function adminHeaders() {
  const token = sessionStorage.getItem(KEY);
  return token ? { authorization: 'Bearer ' + token } : {};
}
export async function ownerLoginMode() {
  const response = await fetch('/api/owner/session', { cache:'no-store' });
  const data = await response.json().catch(() => null);
  if (!response.ok || !['access','password'].includes(data?.mode)) {
    throw new Error('관리자 로그인을 확인하지 못했어요. 페이지를 다시 열어 주세요.');
  }
  return data.mode;
}
