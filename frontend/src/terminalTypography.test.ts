import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const view = readFileSync(new URL('./components/TerminalView.tsx', import.meta.url), 'utf8');
const css = readFileSync(new URL('./terminal-unified.css', import.meta.url), 'utf8');

describe('comfortable terminal typography', () => {
  it('uses configurable line height and uniform letter spacing while columns keep the exact cell grid', () => {
    expect(view).toContain('lineHeight: preferences.terminalLineHeight,');
    expect(view).toContain('letterSpacing: preferences.terminalLetterSpacing,');
  });

  it('keeps every row on one uniform black grid without stripes or cursor bands', () => {
    expect(css).not.toContain('terminal-row-used:nth-child');
    expect(css).not.toContain('inset 0 -1px 0');
    expect(css).not.toContain(':has(.xterm-cursor)');
    expect(view).toContain("classList.toggle('alternate-screen', screenGuard.isActive)");
    expect(view).toContain('updateTerminalRowGuides');
  });
});
