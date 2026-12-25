import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8');
const stately = read('./stately.css');
const settings = read('./components/SettingsDialog.css');

describe('stately workbench', () => {
  it('uses one unified type scale for primary, control and secondary text', () => {
    expect(stately).toContain(':root { --ui-primary-size: 13px; --ui-secondary-size: 11px; --ui-control-size: 12px; }');
    expect(stately).toMatch(/\.preference-row strong \{ font-size: 13px; \}/);
    expect(stately).toMatch(/\.file-table \.file-row \{ font-size: 13px; \}/);
    expect(stately).toMatch(/\.sidebar \.profile-copy strong \{ font-size: 13px; line-height: 18px; \}/);
    expect(stately).toMatch(/\.sidebar \.group-name \{ font-size: 13px; \}/);
  });

  it('keeps the welcome hero upright and calm', () => {
    expect(stately).toMatch(/\.hero-visual \{ transform: none; \}/);
    expect(stately).toMatch(/\.new-protocol-card:hover \{ transform: none; \}/);
    expect(stately).toMatch(/\.visual-window \{ box-shadow: 0 16px 44px var\(--soft-shadow-ink\); \}/);
  });

  it('gives the welcome canvas generous but responsive whitespace', () => {
    expect(stately).toMatch(/\.welcome-hero \{ min-height: 300px; padding: 48px 56px; \}/);
    expect(stately).toMatch(/@media \(max-width: 1100px\) \{[\s\S]*\.welcome-hero \{ padding: 28px; \}/);
  });

  it('lifts resource micro captions to at least 10px', () => {
    expect(stately).toMatch(/\.panel-dock \.resource-panel \.resource-process-columns \{ font-size: 10px; \}/);
    expect(stately).toMatch(/\.panel-dock \.resource-panel \.resource-metric > strong \{ font-size: 18px; \}/);
    expect(stately).toMatch(/\.panel-dock \.resource-panel \.resource-process-command small \{ font-size: 10px; \}/);
  });

  it('keeps history and command strip on the shared control scale', () => {
    expect(stately).toMatch(/\.resource-history \.resource-history-command code \{ font-size: 12px; \}/);
    expect(stately).toMatch(/\.command-strip \.command-chip > button \{ font-size: 12px; \}/);
    expect(stately).toMatch(/\.panel-dock \.resource-history-row \{ min-height: 40px; padding: 5px 6px; \}/);
  });

  it('reads settings categories at the primary scale', () => {
    expect(settings).toMatch(/\.lucasterm-settings-category strong \{\s*font-size: 13px;/);
    expect(settings).toMatch(/\.lucasterm-settings-action strong \{\s*color: var\(--text\);\s*font-size: 13px;/);
  });

  it('never touches terminal surfaces or palette values', () => {
    expect(stately).not.toContain('--terminal:');
    expect(stately).not.toContain('#000000');
    expect(stately).not.toMatch(/\.terminal-host|\.xterm/);
  });
});
