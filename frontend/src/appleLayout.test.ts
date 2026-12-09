import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8');
const layout = read('./apple-layout.css');
const settings = read('./components/SettingsDialog.css');
const main = read('./main.tsx');

describe('Apple layout language', () => {
  it('loads the layout pass after every other stylesheet', () => {
    const imports = [...main.matchAll(/import '\.\/([\w-]+\.css)'/g)].map((m) => m[1]);
    expect(imports[imports.length - 1]).toBe('apple-layout.css');
  });

  it('gives the source list a Finder material distinct from the content toolbar', () => {
    expect(layout).toContain('--sidebar-material: color-mix(in srgb, var(--surface-2) 30%, var(--surface));');
    expect(layout).toMatch(/\.sidebar-shell \.sidebar, \.sidebar-shell \.left-console \{[^}]*background: var\(--sidebar-material\)/);
    expect(layout).toMatch(/\.sidebar-shell \.panel-dock-tabs \{[^}]*background: var\(--sidebar-material\)/);
    expect(layout).toMatch(/\.resource-shell \.panel-dock-tabs, \.workspace-header \{[^}]*background: var\(--surface\)/);
  });

  it('keeps one continuous toolbar hairline', () => {
    expect(layout).toMatch(/\.panel-dock-tabs, \.workspace-header \{ border-bottom: 1px solid var\(--line\); \}/);
  });

  it('centers the welcome canvas like an Apple product page', () => {
    expect(layout).toMatch(/\.welcome-scroll > \* \{[^}]*width: min\(100%, 1060px\)/);
    expect(layout).toMatch(/\.welcome-scroll > \* \{[^}]*margin-inline: auto/);
  });

  it('uses the macOS System Settings solid accent selection', () => {
    expect(settings).toMatch(/\.lucas-settings-category\.selected \{[^}]*background: var\(--accent\);[^}]*color: #fff;/);
    expect(settings).not.toMatch(/\.lucas-settings-category\.selected \{[^}]*--mint/);
    expect(settings).toMatch(/\.shortcut-capture\.recording \{[^}]*border-color: var\(--accent\)/);
  });

  it('dims sheets with the neutral theme scrim', () => {
    expect(layout).toMatch(/\.modal-backdrop, \.palette-backdrop \{ background: var\(--scrim\); \}/);
  });

  it('never touches terminal surfaces or palette values', () => {
    expect(layout).not.toContain('--terminal:');
    expect(layout).not.toContain('#000000');
    expect(layout).not.toMatch(/\.terminal-host|\.xterm/);
  });
});
