// 클립보드 복사. 권한이 없거나 오래된 브라우저면 숨긴 textarea 로 한 번 더 시도.
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* 아래 방법으로 */
  }
  const a = document.createElement('textarea');
  a.value = text;
  a.style.cssText = 'position:fixed;opacity:0';
  document.body.appendChild(a);
  a.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  a.remove();
  return ok;
}
