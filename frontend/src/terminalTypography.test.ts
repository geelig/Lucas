import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const view = readFileSync(new URL('./components/TerminalView.tsx', import.meta.url), 'utf8');
const css = readFileSync(new URL('./terminal-unified.css', import.meta.url), 'utf8');

describe('comfortable terminal typography', () => {
  it('uses the standard cell grid without extra row or column spacing', () => {
    expect(view).toContain('lineHeight: 1,');
    expect(view).toContain('letterSpacing: 0,');
  });

  it('adds subtle row guides and a current-row band outside full-screen apps', () => {
    expect(css).toContain('.terminal-host:not(.alternate-screen) .xterm-rows > div.terminal-row-used');
    expect(css).toContain('box-shadow: inset 0 -1px 0 rgba(255, 255, 255, .045)');
    expect(css).toContain('.terminal-host:not(.alternate-screen) .xterm-rows > div.terminal-row-used:has(.xterm-cursor)');
    expect(view).toContain("classList.toggle('alternate-screen', screenGuard.isActive)");
    expect(view).toContain('updateTerminalRowGuides');
  });
});
