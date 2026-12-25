import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8');
const apple = read('./apple-design.css');
const styles = read('./styles.css');
const main = read('./main.tsx');

describe('Apple design language', () => {
  it('loads the Apple pass after every other stylesheet', () => {
    const imports = [...main.matchAll(/import '\.\/([\w-]+\.css)'/g)].map((m) => m[1]);
    expect(imports[imports.length - 1]).toBe('windterm.css');
    expect(imports[imports.length - 2]).toBe('apple-layout.css');
    expect(imports[imports.length - 3]).toBe('stately.css');
    expect(imports[imports.length - 4]).toBe('apple-design.css');
    expect(imports).not.toContain('flat-workbench.css');
  });

  it('uses rounded Safari-style session tabs without a hard marker', () => {
    const tab = apple.match(/\.work-tab \{([^}]*)\}/)?.[1] ?? '';
    expect(tab).toContain('border-radius: 8px');
    expect(tab).toContain('border-right: 0');
    expect(apple).toMatch(/\.work-tab\.active::after \{ display: none; \}/);
  });

  it('renders module tabs as a segmented capsule strip', () => {
    expect(apple).toMatch(/\.panel-dock-tabs \.panel-dock-tab-scroll > button \{[^}]*border-radius: 7px/);
    expect(apple).toMatch(/\.panel-dock-tabs \.panel-dock-tab-scroll > button\.active \{[^}]*background: var\(--selected\)/);
    expect(apple).toMatch(/\.panel-dock-tabs \.panel-dock-tab-scroll > button\.active \{[^}]*box-shadow: none/);
  });

  it('gives the source list inset rounded rows with tinted selection', () => {
    expect(apple).toMatch(/\.sidebar \.group-row, \.sidebar \.profile-row \{[^}]*margin: 1px 8px/);
    expect(apple).toMatch(/\.sidebar \.group-row, \.sidebar \.profile-row \{[^}]*border-radius: 6px/);
    expect(apple).toMatch(/\.sidebar \.profile-row\.selected \{[^}]*background: var\(--selected\)/);
  });

  it('keeps the relaxed rhythm from the previous pass', () => {
    expect(apple).toMatch(/\.sidebar \.group-row, \.sidebar \.profile-row \{[^}]*min-height: 38px/);
    expect(apple).toMatch(/\.resource-history-row \{[^}]*min-height: 40px/);
    expect(apple.match(/\.preference-row \{([^}]*)\}/)?.[1]).toContain('padding: 12px 0');
    expect(apple).toMatch(/\.file-table \.file-row \{[^}]*min-height: 36px/);
  });

  it('uses the macOS system palette for accents in every theme', () => {
    expect(styles).toContain('--mint: #30d158; --violet: #bf5af2; --accent: #0a84ff; --danger: #ff6961; --warning: #ffd60a;');
    expect(styles).toContain('--mint: #1f7a35; --violet: #8944ab; --accent: #007aff; --danger: #d70015; --warning: #b25000;');
    expect(styles).toContain('font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", "PingFang SC", "Helvetica Neue", sans-serif;');
  });

  it('quiets hairlines so elevation carries the hierarchy', () => {
    expect(apple).toContain(':root { --line: rgba(255, 255, 255, .14); --line-strong: rgba(255, 255, 255, .26); }');
    expect(apple).toContain(':root[data-theme="daylight"] { --line: rgba(32, 32, 38, .10); --line-strong: rgba(32, 32, 38, .18); }');
  });

  it('never touches terminal surfaces or palette values', () => {
    expect(apple).not.toContain('--terminal:');
    expect(apple).not.toContain('#000000');
    expect(apple).not.toMatch(/\.terminal-host|\.xterm/);
  });
});
