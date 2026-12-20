// 데일리 모드: 플레이어 현지 날짜(YYYYMMDD)를 시드로 쓴다. 같은 날이면 모두 같은 길.
export function todayKey(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function dailySeed(key = todayKey()): number {
  return Number(key.replace(/-/g, ''));
}

export function dailyLabel(key = todayKey()): string {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}
