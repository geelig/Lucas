const PREFIX = 'lucasterm';
const LEGACY_PREFIXES = ['nexio', 'lucas'];

export function readStored(key: string): string | null {
  try {
    const storage = globalThis.localStorage;
    if (!storage) return null;
    const current = storage.getItem(`${PREFIX}.${key}`);
    if (current !== null) return current;
    for (const prefix of LEGACY_PREFIXES) {
      const legacy = storage.getItem(`${prefix}.${key}`);
      if (legacy !== null) return legacy;
    }
    return null;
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
    for (const prefix of LEGACY_PREFIXES) storage.removeItem(`${prefix}.${key}`);
  } catch { /* Ignore unavailable storage. */ }
}
