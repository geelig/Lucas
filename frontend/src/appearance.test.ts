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
    expect(JSON.parse(localStorage.getItem(`lucasterm.${APPEARANCE_STORAGE_KEY}`) || '{}')).toEqual({
      version: 3, overrides: { background: '#102030', permission: '#a1b2c3', fileName: '#fedcba' },
    });
  });

  it('falls back to defaults for malformed JSON and non-object values', () => {
    localStorage.setItem(`lucasterm.${APPEARANCE_STORAGE_KEY}`, '{bad json');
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
    localStorage.setItem('lucasterm.appearance', JSON.stringify({ background: '#1c1c1c', permissionRead: '#6796E6', historyTimestamp: '#f8f8f2', owner: '#123abc' }));
    expect(load()).toEqual({ ...DEFAULT_APPEARANCE, owner: '#123abc' });
    const vivid = defaultPalette('midnight', 'vivid');
    expect(load('midnight', 'vivid')).toEqual({ ...vivid, owner: '#123abc' });
    expect(vivid.permissionRead).toBe('#7eb4ff');
    expect(load('daylight').background).toBe(defaultPalette('daylight', 'soft').background);
  });

  it('does not let legacy overrides mask WindTerm but keeps new WindTerm customizations', () => {
    localStorage.setItem('lucasterm.appearance', JSON.stringify({ version: 2, overrides: { historyTimestamp: '#ffffff', promptHost: '#ffffff' } }));
    const windterm = defaultPalette('midnight', 'windterm');
    expect(load('midnight', 'windterm')).toEqual(windterm);
    expect(windterm.historyTimestamp).toBe('#808080');
    save({ ...windterm, historyTimestamp: '#123456' }, 'midnight', 'windterm');
    expect(load('midnight', 'windterm').historyTimestamp).toBe('#123456');
  });

  it('locks the extracted WindTerm dige-black terminal palette', () => {
    for (const theme of ['midnight', 'graphite'] as const) {
      expect(terminalTheme(theme, 'windterm')).toMatchObject({
        background: '#1c1c1c', foreground: '#f8f8f2',
        black: '#333333', red: '#c4265e', green: '#86b42b', yellow: '#d0a500', blue: '#3465a4', magenta: '#8c6bc8', cyan: '#56adbc', white: '#e3e3dd',
        brightBlack: '#666666', brightRed: '#f92672', brightGreen: '#a6e22e', brightYellow: '#9e862f', brightBlue: '#819aff', brightMagenta: '#ae81ff', brightCyan: '#66d9ef', brightWhite: '#f8f8f2',
        selectionBackground: '#5050ff80', selectionInactiveBackground: '#5050ff66',
      });
      const roles = defaultPalette(theme, 'windterm');
      expect(roles.comment).toBe('#75715e');
      expect(roles.muted).toBe('#808080');
      expect(roles.lineNumber).toBe('#808080');
      expect(roles.keyword).toBe('#f92672');
      expect(roles.constant).toBe('#ae81ff');
      expect(roles.number).toBe('#ae81ff');
      expect(roles.function).toBe('#a6e22e');
      expect(roles.typeName).toBe('#66d9ef');
      expect(roles.variable).toBe('#fd971f');
      expect(roles.error).toBe('#f44747');
      expect(roles.success).toBe('#32cd32');
      expect(roles.info).toBe('#6796e6');
      expect(roles.string).toBe('#e6db74');
      expect(roles.url).toBe('#66d9ef');
      expect(roles.warning).toBe('#cd9731');
      expect(roles.historyTimestamp).toBe('#808080');
      expect(roles.fileDirectory).toBe('#00af00');
    }
    // dige-white text.selection 405050FF (AARRGGBB) -> #5050ff at 25% alpha.
    expect(terminalTheme('daylight', 'windterm')).toMatchObject({
      selectionBackground: '#5050ff40', selectionInactiveBackground: '#5050ff33',
    });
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
    // WindTerm mirrors the authentic dige-black scheme, whose comment/muted/
    // timestamp grays sit below AA by design; its exact values are locked above.
    const presets = theme === 'daylight' ? ['soft', 'vivid'] as const : ['soft', 'vivid', 'classic'] as const;
    for (const preset of presets) {
      const { background, ...roles } = defaultPalette(theme, preset);
      for (const [role, color] of Object.entries(roles)) {
        const pair = [luminance(background), luminance(color)].sort((a, b) => b - a);
        expect((pair[0] + .05) / (pair[1] + .05), `${theme}/${preset}: ${role}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('uses brighter classic token colors without changing the black surface', () => {
    const dark = defaultPalette('midnight', 'classic');
    expect(dark.background).toBe('#000000');
    expect(dark.foreground).toBe('#ffffff');
    expect(dark.permission).toBe('#c77ff0');
    expect(dark.permissionRead).toBe('#82afff');
    expect(dark.permissionWrite).toBe('#e2ad45');
    expect(dark.permissionExecute).toBe('#ff6565');
    expect(dark.permissionDash).toBe('#b8ef62');
    expect(dark.command).toBe('#7de8f5');
    expect(dark.option).toBe('#ffab61');
    expect(dark.number).toBe('#c29bff');
    expect(dark.string).toBe('#f4e78c');
    expect(dark.muted).toBe('#aaa58f');
    // Graphite must not apply the vivid contrast override to classic colors.
    expect(defaultPalette('graphite', 'classic').currentTimestamp).toBe('#ff5f91');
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
      background: '#000000', foreground: '#ffffff',
      black: '#8b857a', red: '#e35b80', green: '#a8d65c', yellow: '#e5bd45', blue: '#6f9ee8', magenta: '#b38ce0', cyan: '#79cbd8', white: '#f5f5f5',
      brightBlack: '#aaa58f', brightRed: '#ff5f91', brightGreen: '#b8ef62', brightYellow: '#f4e78c', brightBlue: '#9ab6ff', brightMagenta: '#c29bff', brightCyan: '#7de8f5', brightWhite: '#ffffff',
    });
    expect(terminalTheme('daylight', 'classic')).toMatchObject({
      background: '#ffffff', foreground: '#333333',
      black: '#272822', red: '#dc322f', green: '#32cd32', yellow: '#ffd700', blue: '#3465a4', magenta: '#d33682', cyan: '#3a96dd', white: '#d3d3d3',
      brightBlack: '#333333', brightRed: '#ff7882', brightGreen: '#3cb371', brightYellow: '#d2691e', brightBlue: '#80baff', brightMagenta: '#d778ff', brightCyan: '#78ffff', brightWhite: '#708090',
    });
    expect(load('midnight', 'classic').permission).toBe('#c77ff0');
  });
});
