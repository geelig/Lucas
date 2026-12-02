import { describe, expect, it } from 'vitest';
import { terminalRowIsUsed, updateTerminalRowGuides } from './terminalRowGuides';

describe('terminal row guides', () => {
  it('marks only rows with visible content or a cursor', () => {
    expect(terminalRowIsUsed('file.txt', false)).toBe(true);
    expect(terminalRowIsUsed('   ', false)).toBe(false);
    expect(terminalRowIsUsed('', true)).toBe(true);
  });

  it('updates row classes without changing terminal content', () => {
    const used: string[] = [];
    const blank: string[] = [];
    const rows = [
      { textContent: 'file.txt', querySelector: () => null, classList: { toggle: (_name: string, value: boolean) => { if (value) used.push('used'); } } },
      { textContent: '   ', querySelector: () => null, classList: { toggle: (_name: string, value: boolean) => { if (!value) blank.push('blank'); } } },
    ];
    updateTerminalRowGuides({ querySelectorAll: () => rows } as unknown as HTMLElement);
    expect(used).toEqual(['used']);
    expect(blank).toEqual(['blank']);
  });
});
