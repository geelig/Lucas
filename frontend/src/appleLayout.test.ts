import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8');
const layout = read('./apple-layout.css');
const settings = read('./components/SettingsDialog.css');
const main = read('./main.tsx');

describe('Apple layout language', () => {
  it('loads the layout pass after every other stylesheet', () => {
    const imports = [...main.matchAll(/import '\.\/([\w-]+\.css)'/g)].map((m) => m[1]);
    expect(imports[imports.length - 1]).toBe('windterm.css');
    expect(imports[imports.length - 2]).toBe('apple-layout.css');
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
    expect(settings).toMatch(/\.lucasterm-settings-category\.selected \{[^}]*background: var\(--accent\);[^}]*color: #fff;/);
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

describe('Apple layout v3.4.0 refinement', () => {
  it('gives both docks the same Finder source-list material', () => {
    expect(layout).toMatch(/\.resource-shell \.resource-panel, \.resource-shell \.resource-history, \.resource-shell \.file-panel {[^}]*background: var\(--sidebar-material\)/);
    expect(layout).toMatch(/\.resource-shell \.file-table-heading {[^}]*background: var\(--sidebar-material\)/);
  });

  it('aligns every dock search field on the 8px inset grid with one focus ring', () => {
    expect(layout).toMatch(/\.sidebar \.search-box {[^}]*margin: 8px;/);
    expect(layout).toMatch(/\.panel-dock \.resource-panel \.resource-filter {[^}]*height: 32px; margin: 8px; padding: 0 9px;/);
    expect(layout).toMatch(/\.panel-dock \.resource-panel \.resource-filter {[^}]*border-radius: 8px;/);
    expect(layout).toMatch(/\.panel-dock \.resource-panel \.resource-filter:focus-within {[^}]*border-color: var\(--accent\); box-shadow: 0 0 0 3px var\(--focus-halo\);/);
    expect(layout).toMatch(/\.panel-dock \.resource-history \.resource-history-search:focus-within {[^}]*border-color: var\(--accent\)/);
  });

  it('keeps hover a translucent whisper instead of a solid slab', () => {
    expect(layout).toMatch(/\.sidebar \.profile-row:hover, \.sidebar \.group-row:hover { background: color-mix\(in srgb, var\(--surface-3\) 55%, transparent\); }/);
    expect(layout).toMatch(/\.work-tab:hover { background: color-mix\(in srgb, var\(--surface-3\) 55%, transparent\); }/);
    expect(layout).toMatch(/\.file-table \.file-row:hover { background: color-mix\(in srgb, var\(--surface-3\) 55%, transparent\); }/);
    expect(layout).toMatch(/\.work-tab\.active, \.work-tab\.active:hover { background: var\(--surface-3\); }/);
    expect(layout).toMatch(/\.file-table \.file-row\.selected, \.file-table \.file-row\.selected:hover { background: var\(--selected\); }/);
  });

  it('settles welcome cards on one 12px radius with quiet hairlines and 12px gutters', () => {
    expect(layout).toMatch(/\.new-protocol-card {[^}]*border-color: color-mix\(in srgb, var\(--line\) 55%, transparent\); border-radius: 12px;/);
    expect(layout).toMatch(/\.recent-card {[^}]*border-color: color-mix\(in srgb, var\(--line\) 55%, transparent\); border-radius: 12px;/);
    expect(layout).toMatch(/\.new-protocol-grid, \.recent-grid { gap: 12px; }/);
    expect(layout).toMatch(/\.welcome-scroll { padding: 24px 32px; }/);
    expect(layout).toMatch(/\.visual-window { border-radius: 12px; border-color: var\(--line\); }/);
  });

  it('composes empty states with a tinted glyph tile and a single pill call to action', () => {
    expect(layout).toMatch(/\.sidebar \.library-empty > svg {[^}]*border-radius: 12px; color: var\(--accent\)/);
    expect(layout).toMatch(/\.sidebar \.library-empty strong {[^}]*font-size: 13px;/);
    expect(layout).toMatch(/\.sidebar \.library-empty p {[^}]*font-size: 11px;/);
    expect(layout).toMatch(/\.sidebar \.library-empty button {[^}]*border-radius: 999px; background: var\(--accent\); color: #fff;/);
    expect(layout).toMatch(/\.panel-dock \.resource-panel \.resource-empty strong { font-size: 13px; font-weight: 600; }/);
    expect(layout).toMatch(/\.panel-dock \.resource-panel \.resource-empty p {[^}]*font-size: 11px;/);
  });

  it('lays resource data on quiet inset tiles with tabular numerals', () => {
    expect(layout).toMatch(/\.panel-dock \.resource-panel \.resource-metric {[^}]*border-radius: 8px; background: color-mix\(in srgb, var\(--surface-3\) 30%, transparent\);/);
    expect(layout).toMatch(/\.panel-dock \.resource-panel \.resource-metrics { gap: 8px; }/);
    expect(layout).toMatch(/\.panel-dock \.resource-panel \.resource-card-title strong { font-size: 13px; font-weight: 550; }/);
    expect(layout).toMatch(/\.sidebar \.group-copy small {[^}]*background: transparent;[^}]*font-size: 11px; font-variant-numeric: tabular-nums;/);
  });

  it('reads banner and chrome captions on the 13/11 type scale', () => {
    expect(layout).toMatch(/\.terminal-disconnected \.terminal-disconnected-text strong { font-size: 13px;/);
    expect(layout).toMatch(/\.terminal-disconnected \.terminal-disconnected-text span { font-size: 11px;/);
    expect(layout).toMatch(/\.file-table-heading \.file-heading-cell > button { color: var\(--faint\); font-size: 11px; }/);
    expect(layout).toMatch(/\.panel-dock \.resource-history \.resource-history-command small { font-size: 11px; }/);
    expect(layout).toMatch(/\.section-heading > span { font-size: 11px; }/);
  });
});

describe('Apple layout v3.4.1 session outline', () => {
  it('keeps folder counts readable at the visible edge as a Finder capsule', () => {
    expect(layout).toMatch(/\.sidebar \.group-copy small \{[^}]*position: sticky; right: 8px;[^}]*background: color-mix\(in srgb, var\(--surface-3\) 62%, transparent\)/);
    expect(layout).toMatch(/\.sidebar \.group-row:hover \.group-copy small \{[^}]*background: color-mix\(in srgb, var\(--surface-3\) 82%, transparent\)/);
  });

  it('aligns folder glyphs and session glyphs on fixed icon columns', () => {
    expect(layout).toMatch(/\.sidebar \.group-toggle \{[^}]*height: 24px/);
    expect(layout).toMatch(/\.sidebar \.protocol-gem \{[^}]*width: 20px; height: 20px;/);
    expect(layout).toMatch(/\.sidebar \.profile-open \{[^}]*gap: 8px; padding: 4px 6px 4px 13px;/);
    const sidebar = read('./components/Sidebar.tsx');
    expect(sidebar).toContain('size={16}');
  });

  it('tightens the outline rhythm without shrinking the type scale', () => {
    expect(layout).toMatch(/\.sidebar \.group-row \{ min-height: 28px; \}/);
    expect(layout).toMatch(/\.sidebar \.profile-copy \{ gap: 1px; \}/);
    expect(layout).toMatch(/\.sidebar \.profile-copy \.connection-address \{[^}]*font-size: 11px;/);
    const stately = read('./stately.css');
    expect(stately).toContain('.sidebar .profile-copy strong { font-size: 13px; line-height: 18px; }');
  });
});
