import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readStored, removeStored, writeStored } from './storage';

describe('LucasTerm storage compatibility', () => {
  beforeEach(() => {
    const values = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, String(value)); },
      removeItem: (key: string) => { values.delete(key); },
    });
  });

  it('reads and writes the LucasTerm namespace', () => {
    localStorage.setItem('lucasterm.preferences', '{"theme":"midnight"}');
    expect(readStored('preferences')).toBe('{"theme":"midnight"}');
    writeStored('preferences', '{"theme":"graphite"}');
    expect(readStored('preferences')).toBe('{"theme":"graphite"}');
    expect(localStorage.getItem('lucasterm.preferences')).toBe('{"theme":"graphite"}');
    removeStored('preferences');
    expect(readStored('preferences')).toBeNull();
  });

  it('reads legacy Lucas keys and removes both namespaces', () => {
    localStorage.setItem('lucas.appearance', '{"legacy":true}');
    expect(readStored('appearance')).toBe('{"legacy":true}');
    writeStored('appearance', '{"legacy":false}');
    expect(readStored('appearance')).toBe('{"legacy":false}');
    removeStored('appearance');
    expect(localStorage.getItem('lucasterm.appearance')).toBeNull();
    expect(localStorage.getItem('lucas.appearance')).toBeNull();
  });
});
