import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { defaultPalette } from './appearance';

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
    background: '#242428', inset: '#2a2a30', surface: '#303036', surface2: '#3a3a41', surface3: '#45454e',
    text: '#f0f0f2', muted: '#d2d2d8', faint: '#bcbcc5', sample: '#303036',
  },
  graphite: {
    selector: ':root[data-theme="graphite"], .theme-preview-graphite .theme-sample',
    background: '#292a2e', inset: '#303137', surface: '#35363c', surface2: '#404248', surface3: '#4b4e56',
    text: '#f1f1f3', muted: '#d4d5da', faint: '#c0c2ca', sample: '#35363c',
  },
} as const;

describe('legible dark UI themes', () => {
  it.each(Object.entries(expected))('uses the elevated macOS-style gray scale for %s', (_theme, theme) => {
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
    expect(theme.text).not.toBe('#ffffff');
  });

  it('lifts only soft and vivid terminal surfaces, preserving classic and daylight', () => {
    for (const preset of ['soft', 'vivid'] as const) {
      expect(defaultPalette('midnight', preset)).toMatchObject({ background: '#1b1b1e', foreground: '#f0f0f2' });
      expect(defaultPalette('graphite', preset)).toMatchObject({ background: '#202124', foreground: '#f1f1f3' });
    }
    for (const theme of ['midnight', 'graphite'] as const) {
      expect(defaultPalette(theme, 'classic')).toMatchObject({ background: '#1c1c1c', foreground: '#f8f8f2' });
    }
    expect(defaultPalette('daylight', 'soft')).toMatchObject({ background: '#f5f5f7', foreground: '#252529' });
  });
});
