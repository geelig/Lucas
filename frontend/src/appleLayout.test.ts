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

  it('gives the source list a visibly distinct Finder material', () => {
    expect(layout).toContain('--sidebar-material: color-mix(in srgb, var(--surface-2) 80%, var(--surface));');
    expect(layout).toMatch(/\.sidebar-shell \.sidebar, \.sidebar-shell \.left-console, \.sidebar-shell \.file-panel \{[^}]*background: var\(--sidebar-material\)/);
  });

  it('keeps one unified toolbar band with a single hairline', () => {
    expect(layout).toMatch(/\.panel-dock-tabs, \.workspace-header \{[^}]*background: var\(--toolbar-material\);[^}]*border-bottom: 1px solid var\(--line\)/);
  });

  it('selects sessions like Finder: solid accent with white content', () => {
    expect(layout).toMatch(/\.sidebar \.profile-row\.selected, \.sidebar \.profile-row\.selected:hover \{ background: var\(--accent\); \}/);
    expect(layout).toMatch(/\.sidebar \.profile-row\.selected \.profile-copy strong[^{]*\{ color: #fff; \}/);
  });

  it('centers the welcome hero like an Apple product page with a pill CTA', () => {
    expect(layout).toMatch(/\.welcome-scroll > \* \{[^}]*width: min\(100%, 980px\)/);
    expect(layout).toMatch(/\.welcome-hero \{[^}]*grid-template-columns: 1fr;[^}]*text-align: center/);
    expect(layout).toMatch(/\.hero-button \{[^}]*border-radius: 999px/);
  });

  it('uses the macOS System Settings solid accent selection', () => {
    expect(settings).toMatch(/\.lucas-settings-category\.selected \{[^}]*background: var\(--accent\);[^}]*color: #fff;/);
    expect(settings).toMatch(/\.shortcut-capture\.recording \{[^}]*border-color: var\(--accent\)/);
  });

  it('dims sheets with the neutral theme scrim', () => {
    expect(layout).toMatch(/\.modal-backdrop, \.palette-backdrop \{ background: var\(--scrim\); \}/);
  });

  it('rebuilds the disconnected banner as a macOS notification capsule', () => {
    expect(layout).toMatch(/\.terminal-disconnected \{[^}]*border-radius: 999px/);
    expect(layout).toMatch(/\.terminal-disconnected \{[^}]*top: 16px; bottom: auto;/);
    expect(layout).toMatch(/\.terminal-disconnected \{[^}]*background: var\(--surface-2\)/);
    expect(layout).toMatch(/\.terminal-disconnected\[data-state='closed'\] \.terminal-disconnected-glyph \{[^}]*color: var\(--faint\)/);
    expect(layout).toMatch(/\.terminal-disconnected:not\(\[data-state='closed'\]\) \.terminal-disconnected-glyph \{[^}]*color: var\(--danger\)/);
    expect(layout).toMatch(/\.terminal-disconnected \.button\.secondary \{[^}]*border-radius: 999px;[^}]*background: var\(--accent\); color: #fff;/);
    const view = read('./components/TerminalView.tsx');
    expect(view).toContain('data-state={session.state}');
    expect(view).toContain('terminal-disconnected-glyph');
    expect(view).toContain('<Power size={14} />');
  });

  it('drops the live cursor and focus once a session has stopped', () => {
    const view = read('./components/TerminalView.tsx');
    expect(view).toContain("term.options.cursorBlink = !ended;");
    expect(view).toContain("term.options.cursorInactiveStyle = ended ? 'none' : 'outline';");
    expect(view).toContain('if (ended) term.blur();');
    expect(view).toContain("if (terminal.current && !['error', 'disconnected', 'closed'].includes(session.state)) terminal.current.focus();");
  });

  it('rebuilds folders and sessions as a Finder outline', () => {
    expect(layout).toMatch(/\.sidebar \.group-name \.finder-folder \{[^}]*width: 19px/);
    expect(layout).toMatch(/\.sidebar \.group-copy small \{[^}]*border-radius: 999px/);
    expect(layout).toMatch(/\.sidebar \.protocol-gem \{[^}]*background: transparent/);
    expect(layout).toMatch(/\.sidebar \.profile-copy \.connection-address \{[^}]*font-family: var\(--font-mono\)/);
    const sidebar = read('./components/Sidebar.tsx');
    expect(sidebar).toContain('8 + depth * 20');
    expect(sidebar).toContain('depth * 20');
  });

  it('never touches terminal surfaces or palette values', () => {
    expect(layout).not.toContain('--terminal:');
    expect(layout).not.toContain('#000000');
    expect(layout).not.toMatch(/\.terminal-host|\.xterm/);
  });
});
