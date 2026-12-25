import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { defaultPalette, terminalTheme } from './appearance';

const css = readFileSync(new URL('./styles.css', import.meta.url), 'utf8');

type Rgb = { r: number; g: number; b: number };

function rgb(hex: string): Rgb {
  return {
    r: parseInt(hex.slice(1, 3), 16),
    g: parseInt(hex.slice(3, 5), 16),
    b: parseInt(hex.slice(5, 7), 16),
  };
}

function luminance(hex: string): number {
  const channels = Object.values(rgb(hex)).map((value) => {
    const channel = value / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
}

function contrast(first: string, second: string): number {
  const values = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (values[0] + 0.05) / (values[1] + 0.05);
}

function variables(selector: string): Record<string, string> {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const block = css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`));
  expect(block, `missing CSS block: ${selector}`).not.toBeNull();
  return Object.fromEntries([...block![1].matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((match) => [match[1], match[2].trim()]));
}

const expected = {
  midnight: {
    selector: ':root, .theme-sample',
    background: '#000000', inset: '#0a0a0a', surface: '#202020', surface2: '#2e2e2e', surface3: '#3c3c3c',
    text: '#ffffff', muted: '#f5f5f5', faint: '#e4e4e4', sample: '#202020',
  },
  graphite: {
    selector: ':root[data-theme="graphite"], .theme-preview-graphite .theme-sample',
    background: '#050505', inset: '#0e0e0e', surface: '#232323', surface2: '#303030', surface3: '#3c3c3c',
    text: '#ffffff', muted: '#f5f5f5', faint: '#e4e4e4', sample: '#232323',
  },
} as const;

describe('legible dark UI themes', () => {
  it.each(Object.entries(expected))('keeps black surfaces while increasing foreground clarity for %s', (_theme, theme) => {
    const values = variables(theme.selector);
    expect(values).toMatchObject({
      '--bg': theme.background,
      '--inset': theme.inset,
      '--surface': theme.surface,
      '--surface-2': theme.surface2,
      '--surface-3': theme.surface3,
      '--text': theme.text,
      '--muted': theme.muted,
      '--faint': theme.faint,
    });
    expect(css).toContain(`background: ${theme.sample};`);
    for (const surface of [theme.background, theme.inset, theme.surface, theme.surface2, theme.surface3]) {
      const channels = Object.values(rgb(surface));
      expect(Math.max(...channels) - Math.min(...channels), `${surface} must stay black`).toBe(0);
    }
  });

  it.each(Object.entries(expected))('separates background and panel layers in %s', (_theme, theme) => {
    expect(luminance(theme.inset)).toBeGreaterThan(luminance(theme.background));
    expect(luminance(theme.surface)).toBeGreaterThan(luminance(theme.inset));
    expect(contrast(theme.background, theme.surface)).toBeGreaterThanOrEqual(1.15);
    expect(contrast(theme.surface, theme.surface2)).toBeGreaterThanOrEqual(1.15);
    expect(contrast(theme.surface2, theme.surface3)).toBeGreaterThanOrEqual(1.15);
  });

  it.each(Object.entries(expected))('keeps primary and secondary text at WCAG AA on every %s surface', (_theme, theme) => {
    for (const surface of [theme.background, theme.surface, theme.surface2, theme.surface3]) {
      for (const text of [theme.text, theme.muted, theme.faint]) {
        expect(contrast(text, surface), `${text} on ${surface}`).toBeGreaterThanOrEqual(4.5);
      }
    }
    expect(theme.text).toBe('#ffffff');
  });

  it('keeps black terminal backgrounds without altering daylight', () => {
    for (const preset of ['soft', 'vivid'] as const) {
      expect(defaultPalette('midnight', preset)).toMatchObject({ background: '#050505', foreground: '#ffffff' });
      expect(defaultPalette('graphite', preset)).toMatchObject({ background: '#0a0a0a', foreground: '#ffffff' });
    }
    expect(defaultPalette('midnight', 'classic')).toMatchObject({ background: '#000000', foreground: '#ffffff' });
    expect(defaultPalette('graphite', 'classic')).toMatchObject({ background: '#000000', foreground: '#ffffff' });
    expect(defaultPalette('daylight', 'soft')).toMatchObject({ background: '#f5f5f7', foreground: '#252529' });
  });

  it('uses three bright Snazzy accent colors for usernames, hosts and ports', () => {
    // Sidebar/resource address text shares the bright windterm terminal hues:
    // cyan user, blue host, green port — no pink AND no purple anywhere.
    const colors = { '--address-user': '#9aedfe', '--address-host': '#57c7ff', '--address-port': '#7ee787' };
    for (const theme of Object.values(expected)) {
      const values = { ...variables(':root, .theme-sample'), ...variables(theme.selector) };
      expect(values).toMatchObject(colors);
      for (const surface of [theme.background, theme.inset, theme.surface, theme.surface2, theme.surface3]) {
        for (const color of Object.values(colors)) expect(contrast(color, surface)).toBeGreaterThanOrEqual(4.5);
      }
    }
    expect(css).toContain('--address-user: #2e6a75');
    expect(css).toContain('--address-host: #405b8c');
    expect(css).toContain('--address-port: #6b5686');
  });

  it('keeps server ANSI colors legible on lifted soft and vivid terminal surfaces', () => {
    const roles = ['black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white',
      'brightBlack', 'brightRed', 'brightGreen', 'brightYellow', 'brightBlue', 'brightMagenta', 'brightCyan', 'brightWhite'] as const;
    for (const theme of ['midnight', 'graphite'] as const) {
      // windterm now uses a bright Snazzy-style palette, but ANSI black stays
      // dim by terminal convention (below AA); the exact palette is locked in
      // appearance.test.ts.
      for (const preset of ['soft', 'vivid', 'classic'] as const) {
        const colors = terminalTheme(theme, preset);
        for (const role of roles) {
          expect(contrast(colors[role]!, colors.background!), `${theme}/${preset}/${role}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });
});
