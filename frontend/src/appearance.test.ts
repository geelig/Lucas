import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  APPEARANCE_STORAGE_KEY,
  DEFAULT_APPEARANCE,
  apply,
  colorForRole,
  defaultPalette,
  load,
  save,
  subscribe,
  terminalTheme,
  validate,
  type CustomAppearance,
} from './appearance';

function storageMock() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, String(value)); },
    removeItem: (key: string) => { values.delete(key); },
    clear: () => values.clear(),
  };
}

describe('custom appearance', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', storageMock());
    localStorage.clear();
  });

  it('saves and loads every color', () => {
    const expected: CustomAppearance = {
      ...DEFAULT_APPEARANCE,
      background: '#102030',
      permission: '#A1B2C3',
      fileName: '#fedcba',
    };
    expect(save(expected)).toEqual({ ...expected, permission: '#a1b2c3' });
    expect(load()).toEqual({ ...expected, permission: '#a1b2c3' });
    expect(JSON.parse(localStorage.getItem(`lucas.${APPEARANCE_STORAGE_KEY}`) || '{}')).toEqual({
      version: 2, overrides: { background: '#102030', permission: '#a1b2c3', fileName: '#fedcba' },
    });
  });

  it('falls back to defaults for malformed JSON and non-object values', () => {
    localStorage.setItem(`lucas.${APPEARANCE_STORAGE_KEY}`, '{bad json');
    expect(load()).toEqual(DEFAULT_APPEARANCE);
    expect(validate(null)).toEqual(DEFAULT_APPEARANCE);
    expect(validate([])).toEqual(DEFAULT_APPEARANCE);
  });

  it('replaces only missing or invalid colors with defaults', () => {
    const result = validate({ background: '#010203', owner: 'red', size: '#abcd' });
    expect(result.background).toBe('#010203');
    expect(result.owner).toBe(DEFAULT_APPEARANCE.owner);
    expect(result.size).toBe(DEFAULT_APPEARANCE.size);
    expect(result.fileName).toBe(DEFAULT_APPEARANCE.fileName);
    expect(colorForRole('owner', result)).toBe(DEFAULT_APPEARANCE.owner);
    expect(colorForRole('background', { background: '#A0B0C0' })).toBe('#a0b0c0');
  });

  it('migrates inherited legacy colors by role and retains custom colors across presets', () => {
    localStorage.setItem('lucas.appearance', JSON.stringify({ background: '#1c1c1c', permissionRead: '#6796E6', historyTimestamp: '#f8f8f2', owner: '#123abc' }));
    expect(load()).toEqual({ ...DEFAULT_APPEARANCE, owner: '#123abc' });
    const vivid = defaultPalette('midnight', 'vivid');
    expect(load('midnight', 'vivid')).toEqual({ ...vivid, owner: '#123abc' });
    expect(vivid.permissionRead).toBe('#63a0ee');
    expect(load('daylight').background).toBe(defaultPalette('daylight', 'soft').background);
  });

  it('notifies open terminals on save without freezing inherited colors to one theme', () => {
    const onChange = vi.fn();
    const unsubscribe = subscribe(onChange);
    const daylight = defaultPalette('daylight', 'soft');
    const before = load('daylight');
    expect(load('daylight')).toBe(before);
    save({ ...daylight, foreground: '#374655' }, 'daylight', 'soft');
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(load('daylight').foreground).toBe('#374655');
    expect(load().background).toBe(DEFAULT_APPEARANCE.background);
    save(daylight, 'daylight', 'soft');
    expect(load()).toEqual(DEFAULT_APPEARANCE);
    unsubscribe();
  });

  it('uses the terminal background without overriding the app theme', () => {
    const style = { setProperty: vi.fn() };
    const value = load('daylight');
    apply(value, { style } as unknown as HTMLElement);
    expect(style.setProperty).toHaveBeenCalledWith('--terminal', value.background);
    expect(style.setProperty).not.toHaveBeenCalledWith('--bg', expect.anything());
    expect(style.setProperty).not.toHaveBeenCalledWith('--text', expect.anything());
    expect(terminalTheme('daylight', 'soft')).toMatchObject({ background: value.background, foreground: value.foreground });
  });

  it.each(['midnight', 'graphite', 'daylight'] as const)('keeps text roles legible in both %s presets', (theme) => {
    const luminance = (hex: string) => [1, 3, 5].reduce((result, offset, index) => {
      const channel = parseInt(hex.slice(offset, offset + 2), 16) / 255;
      return result + [0.2126, 0.7152, 0.0722][index] * (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4);
    }, 0);
    for (const preset of ['soft', 'vivid'] as const) {
      const { background, ...roles } = defaultPalette(theme, preset);
      for (const [role, color] of Object.entries(roles)) {
        const pair = [luminance(background), luminance(color)].sort((a, b) => b - a);
        expect((pair[0] + .05) / (pair[1] + .05), `${theme}/${preset}: ${role}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('copies the reference scheme unchanged for the classic preset', () => {
    const dark = defaultPalette('midnight', 'classic');
    expect(dark.background).toBe('#1c1c1c');
    expect(dark.foreground).toBe('#f8f8f2');
    expect(dark.permission).toBe('#b267e6');
    expect(dark.permissionRead).toBe('#6796e6');
    expect(dark.permissionWrite).toBe('#cd9731');
    expect(dark.permissionExecute).toBe('#f44747');
    expect(dark.permissionDash).toBe('#a6e22e');
    expect(dark.command).toBe('#66d9ef');
    expect(dark.option).toBe('#fd971f');
    expect(dark.number).toBe('#ae81ff');
    expect(dark.string).toBe('#e6db74');
    expect(dark.muted).toBe('#75715e');
    // Graphite must not apply the vivid contrast override to classic colors.
    expect(defaultPalette('graphite', 'classic').currentTimestamp).toBe('#f92672');
    const light = defaultPalette('daylight', 'classic');
    expect(light.background).toBe('#ffffff');
    expect(light.foreground).toBe('#333333');
    expect(light.string).toBe('#448c27');
    expect(light.number).toBe('#dda0dd');
    expect(light.owner).toBe('#7a3e9d');
    expect(light.keyword).toBe('#4b69c6');
    expect(light.command).toBe('#1e90ff');
    expect(light.fileDirectory).toBe('#ff8c00');
    expect(terminalTheme('midnight', 'classic')).toMatchObject({
      background: '#1c1c1c', foreground: '#f8f8f2',
      black: '#333333', red: '#c4265e', green: '#86b42b', yellow: '#d0a500', blue: '#3465a4', magenta: '#8c6bc8', cyan: '#56adbc', white: '#e3e3dd',
      brightBlack: '#666666', brightRed: '#f92672', brightGreen: '#a6e22e', brightYellow: '#9e862f', brightBlue: '#819aff', brightMagenta: '#ae81ff', brightCyan: '#66d9ef', brightWhite: '#f8f8f2',
    });
    expect(terminalTheme('daylight', 'classic')).toMatchObject({
      background: '#ffffff', foreground: '#333333',
      black: '#272822', red: '#dc322f', green: '#32cd32', yellow: '#ffd700', blue: '#3465a4', magenta: '#d33682', cyan: '#3a96dd', white: '#d3d3d3',
      brightBlack: '#333333', brightRed: '#ff7882', brightGreen: '#3cb371', brightYellow: '#d2691e', brightBlue: '#80baff', brightMagenta: '#d778ff', brightCyan: '#78ffff', brightWhite: '#708090',
    });
    expect(load('midnight', 'classic').permission).toBe('#b267e6');
  });
});
