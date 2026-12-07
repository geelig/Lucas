import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const view = readFileSync(new URL('./components/TerminalView.tsx', import.meta.url), 'utf8');
const css = readFileSync(new URL('./terminal-unified.css', import.meta.url), 'utf8');
const styles = readFileSync(new URL('./styles.css', import.meta.url), 'utf8');
const prefs = readFileSync(new URL('./preferences.ts', import.meta.url), 'utf8');
const settings = readFileSync(new URL('./components/SettingsDialog.tsx', import.meta.url), 'utf8');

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

  it('uses Apple system fonts everywhere: SF Pro for UI and SF Mono for code', () => {
    expect(styles).toContain('font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text"');
    expect(styles).toContain('--font-mono: ui-monospace, "SF Mono", SFMono-Regular, Menlo, Monaco, monospace;');
    expect(styles).not.toContain('font-family: monospace');
    expect(prefs).toContain("fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace'");
    expect(settings).toContain('<option value="ui-monospace, SFMono-Regular, Menlo, monospace">SF Mono</option>');
  });

  it('migrates the pre-ui-monospace default without touching explicit choices', () => {
    expect(prefs).toContain("saved.fontFamily === 'SFMono-Regular, Menlo, monospace'");
    expect(prefs).toContain('!saved.fontFamily');
  });
});
