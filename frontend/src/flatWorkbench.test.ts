import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8');
const flat = read('./flat-workbench.css');
const main = read('./main.tsx');

describe('flat workbench chrome', () => {
  it('loads the flat pass after every other stylesheet', () => {
    const imports = [...main.matchAll(/import '\.\/([\w-]+\.css)'/g)].map((m) => m[1]);
    expect(imports[imports.length - 1]).toBe('flat-workbench.css');
  });

  it('squares session tabs and uses a straight full-width active marker', () => {
    const marker = flat.match(/\.work-tab\.active::after\s*\{([^}]*)\}/)?.[1] ?? '';
    expect(marker).toContain('left: 0');
    expect(marker).toContain('right: 0');
    expect(marker).toContain('border-radius: 0');
  });

  it('flattens module tabs and tree rows into full-bleed strips', () => {
    expect(flat).toMatch(/\.panel-dock-tabs \.panel-dock-tab-scroll > button\s*\{[^}]*border-radius: 0/);
    expect(flat).toMatch(/\.sidebar \.group-row, \.sidebar \.profile-row\s*\{[^}]*border-radius: 0/);
    expect(flat).toMatch(/\.sidebar \.group-row, \.sidebar \.profile-row\s*\{[^}]*margin: 0/);
  });

  it('never touches terminal surfaces or palette values', () => {
    expect(flat).not.toContain('--terminal:');
    expect(flat).not.toContain('#000000');
    expect(flat).not.toMatch(/\.terminal-host|\.xterm/);
  });
});
