const PREFIX = 'nexio';
const LEGACY_PREFIX = 'lucas';

export function readStored(key: string): string | null {
  try {
    const storage = globalThis.localStorage;
    if (!storage) return null;
    return storage.getItem(`${PREFIX}.${key}`) ?? storage.getItem(`${LEGACY_PREFIX}.${key}`);
  } catch {
    return null;
  }
}

export function writeStored(key: string, value: string): void {
  try { globalThis.localStorage?.setItem(`${PREFIX}.${key}`, value); } catch { /* Keep in-memory state when storage is unavailable. */ }
}

export function removeStored(key: string): void {
  try {
    const storage = globalThis.localStorage;
    if (!storage) return;
    storage.removeItem(`${PREFIX}.${key}`);
    storage.removeItem(`${LEGACY_PREFIX}.${key}`);
  } catch { /* Ignore unavailable storage. */ }
}
