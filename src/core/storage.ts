// localStorage wrapper that never throws; falls back to memory when storage is blocked/full.
const memory = new Map<string, string>();
let persistent: boolean | null = null;

function probe(): boolean {
  if (persistent !== null) return persistent;
  try {
    const k = '__sixfold_probe__';
    window.localStorage.setItem(k, '1');
    window.localStorage.removeItem(k);
    persistent = true;
  } catch {
    persistent = false;
  }
  return persistent;
}

export const storage = {
  get persistent(): boolean {
    return typeof window !== 'undefined' && probe();
  },
  getJSON<T>(key: string, fallback: T): T {
    let raw: string | null | undefined = memory.get(key);
    if (typeof window !== 'undefined' && probe()) {
      try {
        raw = window.localStorage.getItem(key) ?? raw;
      } catch {
        /* ignore */
      }
    }
    if (raw == null) return fallback;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  },
  setJSON(key: string, value: unknown): boolean {
    const raw = JSON.stringify(value);
    memory.set(key, raw);
    if (typeof window === 'undefined' || !probe()) return false;
    try {
      window.localStorage.setItem(key, raw);
      return true;
    } catch {
      return false;
    }
  },
};
