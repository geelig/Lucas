import type { ITheme } from '@xterm/xterm';
import type { ThemeName } from './types';
import { readStored, writeStored } from './storage';

export interface CustomAppearance {
  background: string;
  foreground: string;
  permission: string;
  permissionRead: string;
  permissionWrite: string;
  permissionExecute: string;
  permissionDash: string;
  owner: string;
  group: string;
  size: string;
  date: string;
  dateDay: string;
  dateYear: string;
  fileName: string;
  fileDirectory: string;
  fileArchive: string;
  fileExecutable: string;
  fileSymlink: string;
  fileDocument: string;
  fileSource: string;
  fileMedia: string;
  promptUser: string;
  promptHost: string;
  promptPath: string;
  currentTimestamp: string;
  historyTimestamp: string;
  command: string;
  option: string;
  error: string;
  warning: string;
  success: string;
  info: string;
  number: string;
  path: string;
  url: string;
  string: string;
  keyword: string;
  muted: string;
  comment: string;
  constant: string;
  function: string;
  typeName: string;
  operator: string;
  property: string;
  preprocessor: string;
  tag: string;
  variable: string;
  lineNumber: string;
}

export type AppearancePreset = 'windterm' | 'soft' | 'vivid' | 'classic';

export const APPEARANCE_STORAGE_KEY = 'appearance';

const themeBase: Record<ThemeName, { background: string; foreground: string }> = {
  midnight: { background: '#050505', foreground: '#ffffff' },
  graphite: { background: '#0a0a0a', foreground: '#ffffff' },
  daylight: { background: '#f5f5f7', foreground: '#252529' },
};

// Reference token colors on black terminal surfaces.
const classicBase: Record<ThemeName, { background: string; foreground: string }> = {
  midnight: { background: '#000000', foreground: '#ffffff' },
  graphite: { background: '#000000', foreground: '#ffffff' },
  daylight: { background: '#ffffff', foreground: '#333333' },
};

const windtermBase: Record<ThemeName, { background: string; foreground: string }> = {
  midnight: { background: '#1c1c1c', foreground: '#f8f8f2' },
  graphite: { background: '#1c1c1c', foreground: '#f8f8f2' },
  daylight: { background: '#ffffff', foreground: '#333333' },
};

type SemanticRoles = Omit<CustomAppearance, 'background' | 'foreground' | 'fileName' | 'historyTimestamp'>;

// Low-saturation roles tuned for the dark surfaces; every role keeps >= 4.5:1 contrast.
const softDark: SemanticRoles = {
  permission: '#c9a4e8', permissionRead: '#a9c8ff', permissionWrite: '#ebc680', permissionExecute: '#ff9b9b', permissionDash: '#b7ddb0',
  owner: '#d4b8f5', group: '#d4b8f5', size: '#d4b8f5', date: '#b7ddb0', dateDay: '#a9c8ff', dateYear: '#d4b8f5',
  fileDirectory: '#a9c8ff', fileArchive: '#ffa7b5', fileExecutable: '#b7ddb0', fileSymlink: '#a9e5ec', fileDocument: '#e9dda2', fileSource: '#ebc680', fileMedia: '#d4b8f5',
  promptUser: '#c1e7ad', promptHost: '#a9e5ec', promptPath: '#e9dda2', currentTimestamp: '#ffa7b5',
  command: '#c1e7ad', option: '#e9dda2', error: '#ff9b9b', warning: '#ebc680', success: '#b7ddb0', info: '#a9e5ec',
  number: '#d4b8f5', path: '#a9c8ff', url: '#a9e5ec', string: '#e9dda2', keyword: '#c9a4e8', muted: '#b3aab4',
  comment: '#a49dae', constant: '#f2a9d0', function: '#8fdcc4', typeName: '#ffc9a3', operator: '#c9ced9',
  property: '#b9b4f0', preprocessor: '#d9b991', tag: '#9fd4f0', variable: '#f5cf9a', lineNumber: '#8f8a99',
};

// WindTerm dige-black: syntax roles extracted from the app's scheme.theme
// scopes; file-manager, permission and prompt roles keep WindTerm session colors.
const windtermDark: SemanticRoles = {
  permission: '#c76cee', permissionRead: '#63a0ee', permissionWrite: '#dda01d', permissionExecute: '#ff4149', permissionDash: '#9ee900',
  owner: '#c088ff', group: '#c088ff', size: '#c088ff', date: '#9ee900', dateDay: '#63a0ee', dateYear: '#c088ff',
  fileDirectory: '#00af00', fileArchive: '#f92672', fileExecutable: '#00af00', fileSymlink: '#66d9ef', fileDocument: '#00af00', fileSource: '#00af00', fileMedia: '#c088ff',
  promptUser: '#a6e22e', promptHost: '#66d9ef', promptPath: '#e6db74', currentTimestamp: '#f92672',
  command: '#a6e22e', option: '#e6db74', error: '#f44747', warning: '#cd9731', success: '#32cd32', info: '#6796e6',
  number: '#ae81ff', path: '#63a0ee', url: '#66d9ef', string: '#e6db74', keyword: '#f92672', muted: '#808080',
  comment: '#75715e', constant: '#ae81ff', function: '#a6e22e', typeName: '#66d9ef', operator: '#d4dae8',
  property: '#a89dff', preprocessor: '#e0b070', tag: '#7fd4ff', variable: '#fd971f', lineNumber: '#808080',
};

// Higher-energy alternative preset, still contrast-checked on both dark surfaces.
const vividDark: SemanticRoles = {
  permission: '#e38cff', permissionRead: '#7eb4ff', permissionWrite: '#f4b942', permissionExecute: '#ff7b86', permissionDash: '#b5f23c',
  owner: '#d19bff', group: '#d19bff', size: '#d19bff', date: '#b5f23c', dateDay: '#7eb4ff', dateYear: '#d19bff',
  fileDirectory: '#7eb4ff', fileArchive: '#ff6f9d', fileExecutable: '#b5f23c', fileSymlink: '#75e7fa', fileDocument: '#f4e68a', fileSource: '#f4b942', fileMedia: '#d19bff',
  promptUser: '#a9f34c', promptHost: '#75e7fa', promptPath: '#f4e68a', currentTimestamp: '#ff6f9d',
  command: '#a9f34c', option: '#f4e68a', error: '#ff6f9d', warning: '#f4b942', success: '#b5f23c', info: '#75e7fa',
  number: '#d19bff', path: '#7eb4ff', url: '#75e7fa', string: '#f4e68a', keyword: '#cba0ff', muted: '#b0a8b5',
  comment: '#a9a2b8', constant: '#ff8ad4', function: '#5fe8c0', typeName: '#ffb877', operator: '#d4dae8',
  property: '#a89dff', preprocessor: '#e0b070', tag: '#7fd4ff', variable: '#ffd070', lineNumber: '#9a94a8',
};

const softLight: SemanticRoles = {
  permission: '#7a4fc0', permissionRead: '#1f5fbf', permissionWrite: '#8a6100', permissionExecute: '#c0303f', permissionDash: '#2f7d32',
  owner: '#7a4fc0', group: '#7a4fc0', size: '#7a4fc0', date: '#2f7d32', dateDay: '#1f5fbf', dateYear: '#7a4fc0',
  fileDirectory: '#1f5fbf', fileArchive: '#c0303f', fileExecutable: '#2f7d32', fileSymlink: '#11707f', fileDocument: '#8a6100', fileSource: '#a65a16', fileMedia: '#7a4fc0',
  promptUser: '#2f7d32', promptHost: '#11707f', promptPath: '#8a6100', currentTimestamp: '#c0303f',
  command: '#2f7d32', option: '#8a6100', error: '#c0303f', warning: '#8a6100', success: '#2f7d32', info: '#11707f',
  number: '#7a4fc0', path: '#1f5fbf', url: '#11707f', string: '#8a6100', keyword: '#7a4fc0', muted: '#6e6e73',
  comment: '#6b6577', constant: '#b0308a', function: '#0e7a63', typeName: '#a04f16', operator: '#4a4f5c',
  property: '#5a52b8', preprocessor: '#8a6a2f', tag: '#0f6a96', variable: '#9a6212', lineNumber: '#6e6b7a',
};

const vividLight: SemanticRoles = {
  permission: '#8a2be2', permissionRead: '#0a5fd6', permissionWrite: '#8a6100', permissionExecute: '#d70015', permissionDash: '#1d7331',
  owner: '#8944ab', group: '#8944ab', size: '#8944ab', date: '#1d7331', dateDay: '#0a5fd6', dateYear: '#8944ab',
  fileDirectory: '#0a5fd6', fileArchive: '#d70015', fileExecutable: '#1d7331', fileSymlink: '#0071a4', fileDocument: '#8a6100', fileSource: '#c93400', fileMedia: '#8944ab',
  promptUser: '#1d7331', promptHost: '#0071a4', promptPath: '#8a6100', currentTimestamp: '#d70015',
  command: '#1d7331', option: '#8a6100', error: '#d70015', warning: '#8a6100', success: '#1d7331', info: '#0071a4',
  number: '#8944ab', path: '#0a5fd6', url: '#0071a4', string: '#8a6100', keyword: '#8944ab', muted: '#6e6e73',
  comment: '#655e75', constant: '#c0188c', function: '#00755c', typeName: '#b34700', operator: '#3f4452',
  property: '#4a3fd0', preprocessor: '#7d5c1a', tag: '#005f9e', variable: '#8f5400', lineNumber: '#67647a',
};

// Classic preset: token colors copied unchanged from the reference scheme.
const classicDark: SemanticRoles = {
  permission: '#c77ff0', permissionRead: '#82afff', permissionWrite: '#e2ad45', permissionExecute: '#ff6565', permissionDash: '#b8ef62',
  owner: '#d477ef', group: '#d477ef', size: '#c29bff', date: '#b8ef62', dateDay: '#c29bff', dateYear: '#c29bff',
  fileDirectory: '#f4e78c', fileArchive: '#ff5f91', fileExecutable: '#b8ef62', fileSymlink: '#7de8f5', fileDocument: '#f4e78c', fileSource: '#ffab61', fileMedia: '#d477ef',
  promptUser: '#ffffff', promptHost: '#ffffff', promptPath: '#ff5f91', currentTimestamp: '#ff5f91',
  command: '#7de8f5', option: '#ffab61', error: '#ff6565', warning: '#e2ad45', success: '#74dc74', info: '#82afff',
  number: '#c29bff', path: '#f4e78c', url: '#7de8f5', string: '#f4e78c', keyword: '#ff5f91', muted: '#aaa58f',
  comment: '#b0aa96', constant: '#ff9ecb', function: '#74e0c8', typeName: '#ffbe8a', operator: '#d8d8d0',
  property: '#b0a8ff', preprocessor: '#e6c07a', tag: '#8fd8ff', variable: '#ffd88a', lineNumber: '#a09a88',
};

const classicLight: SemanticRoles = {
  permission: '#b267e6', permissionRead: '#6796e6', permissionWrite: '#cd9731', permissionExecute: '#f44747', permissionDash: '#3cb371',
  owner: '#7a3e9d', group: '#7a3e9d', size: '#dda0dd', date: '#20b2aa', dateDay: '#dda0dd', dateYear: '#dda0dd',
  fileDirectory: '#ff8c00', fileArchive: '#f92672', fileExecutable: '#3cb371', fileSymlink: '#1e90ff', fileDocument: '#ff8c00', fileSource: '#fd971f', fileMedia: '#7a3e9d',
  promptUser: '#333333', promptHost: '#333333', promptPath: '#4b69c6', currentTimestamp: '#f92672',
  command: '#1e90ff', option: '#fd971f', error: '#f44747', warning: '#cd9731', success: '#32cd32', info: '#6796e6',
  number: '#dda0dd', path: '#ff8c00', url: '#66d9ef', string: '#448c27', keyword: '#4b69c6', muted: '#aaaaaa',
  comment: '#75715e', constant: '#c7267e', function: '#0c7a5e', typeName: '#c2570f', operator: '#4a4a44',
  property: '#5f52c7', preprocessor: '#8a6d1f', tag: '#0d6da8', variable: '#996200', lineNumber: '#76766a',
};

const historyForeground: Record<ThemeName, Record<AppearancePreset, string>> = {
  // WindTerm themes set margin.timestamp = gray (#808080).
  midnight: { windterm: '#808080', soft: '#ffffff', vivid: '#ffffff', classic: '#ffffff' },
  graphite: { windterm: '#808080', soft: '#ffffff', vivid: '#ffffff', classic: '#ffffff' },
  daylight: { windterm: '#333333', soft: '#3a3a40', vivid: '#252529', classic: '#333333' },
};

const paletteCache = new Map<string, Readonly<CustomAppearance>>();

export function defaultPalette(theme: ThemeName = 'midnight', preset: AppearancePreset = 'soft'): Readonly<CustomAppearance> {
  const key = `${theme}|${preset}`;
  const cached = paletteCache.get(key);
  if (cached) return cached;
  const base = (preset === 'windterm' ? windtermBase[theme] : preset === 'classic' ? classicBase[theme] : themeBase[theme]) ?? themeBase.midnight;
  const roles = theme === 'daylight'
    ? (preset === 'vivid' ? vividLight : preset === 'classic' || preset === 'windterm' ? classicLight : softLight)
    : (preset === 'windterm' ? windtermDark : preset === 'vivid' ? vividDark : preset === 'classic' ? classicDark : softDark);
  const palette: CustomAppearance = {
    background: base.background,
    foreground: base.foreground,
    ...roles,
    fileName: base.foreground,
    historyTimestamp: historyForeground[theme][preset],
  };
  const frozen = Object.freeze(palette);
  paletteCache.set(key, frozen);
  return frozen;
}

export const DEFAULT_APPEARANCE: Readonly<CustomAppearance> = defaultPalette('midnight', 'soft');

const roles = Object.keys(DEFAULT_APPEARANCE) as (keyof CustomAppearance)[];
const colorPattern = /^#[0-9a-f]{6}$/i;

export function validate(value: unknown, defaults: Readonly<CustomAppearance> = DEFAULT_APPEARANCE): CustomAppearance {
  const source = value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
  const appearance = { ...defaults };
  for (const role of roles) {
    const color = source[role];
    if (typeof color === 'string' && colorPattern.test(color)) appearance[role] = color.toLowerCase();
  }
  return appearance;
}

// Values shipped by earlier releases; stored colors matching them were inherited, not chosen.
const legacyVivid: CustomAppearance = {
  background: '#1c1c1c', foreground: '#f8f8f2',
  permission: '#c76cee', permissionRead: '#63a0ee', permissionWrite: '#dda01d', permissionExecute: '#ff4149', permissionDash: '#9ee900',
  owner: '#c088ff', group: '#c088ff', size: '#c088ff', date: '#9ee900', dateDay: '#63a0ee', dateYear: '#c088ff',
  fileName: '#f8f8f2', fileDirectory: '#63a0ee', fileArchive: '#f92672', fileExecutable: '#9ee900', fileSymlink: '#66d9ef', fileDocument: '#e6db74', fileSource: '#dda01d', fileMedia: '#c088ff',
  promptUser: '#a6e22e', promptHost: '#66d9ef', promptPath: '#e6db74', currentTimestamp: '#f92672', historyTimestamp: '#f8f8f2',
  command: '#a6e22e', option: '#e6db74', error: '#f92672', warning: '#dda01d', success: '#9ee900', info: '#66d9ef',
  number: '#c088ff', path: '#63a0ee', url: '#66d9ef', string: '#e6db74', keyword: '#ae81ff', muted: '#888888',
  comment: '#a9a2b8', constant: '#ff8ad4', function: '#5fe8c0', typeName: '#ffb877', operator: '#d4dae8',
  property: '#a89dff', preprocessor: '#e0b070', tag: '#7fd4ff', variable: '#ffd070', lineNumber: '#9a94a8',
};
const legacyExtras: Partial<Record<keyof CustomAppearance, string[]>> = {
  permission: ['#b267e6', '#f92672', '#ff6188'],
  permissionRead: ['#6796e6'],
  permissionWrite: ['#cd9731'],
  permissionExecute: ['#f44747'],
  permissionDash: ['#a6e22e'],
  owner: ['#a6e22e'],
  group: ['#5fd7c0', '#66d9ef'],
  size: ['#ae81ff', '#ffb454'],
  date: ['#a6e22e', '#da70d6', '#e6db74'],
  fileName: ['#66d9ef', '#7fb4ff', '#819aff'],
  currentTimestamp: ['#ff6188'],
};

function legacyOverrides(source: Record<string, unknown>): Partial<CustomAppearance> {
  const overrides: Partial<CustomAppearance> = {};
  for (const role of roles) {
    const color = source[role];
    if (typeof color !== 'string' || !colorPattern.test(color)) continue;
    const normalized = color.toLowerCase();
    const inherited = [legacyVivid[role].toLowerCase(), ...(legacyExtras[role] ?? [])];
    if (!inherited.includes(normalized)) overrides[role] = normalized;
  }
  return overrides;
}

function storedOverrides(raw: string | null): Partial<CustomAppearance> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const record = parsed as Record<string, unknown>;
    if (record.version === 2 || record.version === 3) {
      const overrides = record.overrides;
      return overrides && typeof overrides === 'object' && !Array.isArray(overrides)
        ? overrides as Partial<CustomAppearance>
        : {};
    }
    return legacyOverrides(record);
  } catch {
    return {};
  }
}

function isCurrentAppearanceVersion(raw: string | null): boolean {
  if (!raw) return false;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Boolean(parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      && (parsed as Record<string, unknown>).version === 3);
  } catch {
    return false;
  }
}

const loadCache = new Map<string, { raw: string | null; palette: Readonly<CustomAppearance> }>();

export function load(theme: ThemeName = 'midnight', preset: AppearancePreset = 'soft'): Readonly<CustomAppearance> {
  const defaults = defaultPalette(theme, preset);
  const raw = readStored(APPEARANCE_STORAGE_KEY);
  const key = `${theme}|${preset}`;
  const cached = loadCache.get(key);
  if (cached && cached.raw === raw) return cached.palette;
  // WindTerm was reintroduced after older palettes had already persisted
  // overrides. Ignore those legacy colors once; v3+ customizations are kept.
  const overrides = preset === 'windterm' && !isCurrentAppearanceVersion(raw) ? {} : storedOverrides(raw);
  const palette = Object.freeze(validate(overrides, defaults));
  loadCache.set(key, { raw, palette });
  return palette;
}

const listeners = new Set<() => void>();

export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function save(value: unknown, theme: ThemeName = 'midnight', preset: AppearancePreset = 'soft'): CustomAppearance {
  const defaults = defaultPalette(theme, preset);
  const appearance = validate(value, defaults);
  const overrides: Partial<CustomAppearance> = {};
  for (const role of roles) {
    if (appearance[role] !== defaults[role]) overrides[role] = appearance[role];
  }
  try {
    writeStored(APPEARANCE_STORAGE_KEY, JSON.stringify({ version: 3, overrides }));
  } catch {
    // The validated value remains usable when storage is unavailable.
  }
  loadCache.clear();
  for (const listener of [...listeners]) listener();
  return appearance;
}

let activePalette: Readonly<CustomAppearance> | undefined;

export function colorForRole(role: keyof CustomAppearance, value?: unknown): string {
  if (!roles.includes(role)) return DEFAULT_APPEARANCE.foreground;
  const input = value === undefined ? (activePalette ?? load()) : value;
  const source = input && typeof input === 'object' && !Array.isArray(input)
    ? input as Record<string, unknown>
    : {};
  const color = source[role];
  return typeof color === 'string' && colorPattern.test(color)
    ? color.toLowerCase()
    : DEFAULT_APPEARANCE[role];
}

export function apply(value: unknown = load(), target?: HTMLElement): CustomAppearance {
  const appearance = validate(value);
  activePalette = appearance;
  const root = target ?? (typeof document === 'undefined' ? undefined : document.documentElement);
  if (root) {
    root.style.setProperty('--terminal', appearance.background);
    for (const role of roles) {
      const cssName = role.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
      root.style.setProperty(`--custom-${cssName}`, appearance[role]);
    }
  }
  return appearance;
}

const ansiDark: Record<AppearancePreset, Record<string, string>> = {
  // Authentic dige-black terminal.ansi* values from WindTerm's scheme.theme.
  windterm: {
    black: '#333333', red: '#c4265e', green: '#86b42b', yellow: '#d0a500', blue: '#3465a4', magenta: '#8c6bc8', cyan: '#56adbc', white: '#e3e3dd',
    brightBlack: '#666666', brightRed: '#f92672', brightGreen: '#a6e22e', brightYellow: '#9e862f', brightBlue: '#819aff', brightMagenta: '#ae81ff', brightCyan: '#66d9ef', brightWhite: '#f8f8f2',
  },
  soft: {
    black: '#b3aab4', red: '#ff9b9b', green: '#b7ddb0', yellow: '#ebc680', blue: '#a9c8ff', magenta: '#c9a4e8', cyan: '#a9e5ec', white: '#f5f5f5',
    brightBlack: '#c8bec9', brightRed: '#ffb9c2', brightGreen: '#cbe8c5', brightYellow: '#f2d99e', brightBlue: '#c4d9ff', brightMagenta: '#ddc2f2', brightCyan: '#c2eef2', brightWhite: '#ffffff',
  },
  vivid: {
    black: '#b0a8b5', red: '#ff7b86', green: '#b5f23c', yellow: '#f4b942', blue: '#7eb4ff', magenta: '#e38cff', cyan: '#75e7fa', white: '#f5f5f5',
    brightBlack: '#c4bdc8', brightRed: '#ff6f9d', brightGreen: '#c1f76a', brightYellow: '#f4e68a', brightBlue: '#a6c8ff', brightMagenta: '#cba0ff', brightCyan: '#a0f0fa', brightWhite: '#ffffff',
  },
  classic: {
    black: '#8b857a', red: '#e35b80', green: '#a8d65c', yellow: '#e5bd45', blue: '#6f9ee8', magenta: '#b38ce0', cyan: '#79cbd8', white: '#f5f5f5',
    brightBlack: '#aaa58f', brightRed: '#ff5f91', brightGreen: '#b8ef62', brightYellow: '#f4e78c', brightBlue: '#9ab6ff', brightMagenta: '#c29bff', brightCyan: '#7de8f5', brightWhite: '#ffffff',
  },
};

const ansiLight: Record<AppearancePreset, Record<string, string>> = {
  windterm: {
    black: '#272822', red: '#dc322f', green: '#32cd32', yellow: '#ffd700', blue: '#3465a4', magenta: '#d33682', cyan: '#3a96dd', white: '#d3d3d3',
    brightBlack: '#333333', brightRed: '#ff7882', brightGreen: '#3cb371', brightYellow: '#d2691e', brightBlue: '#80baff', brightMagenta: '#d778ff', brightCyan: '#78ffff', brightWhite: '#708090',
  },
  soft: {
    black: '#3a3a40', red: '#c0303f', green: '#2f7d32', yellow: '#8a6100', blue: '#1f5fbf', magenta: '#7a4fc0', cyan: '#11707f', white: '#6e6e73',
    brightBlack: '#55555c', brightRed: '#a02432', brightGreen: '#256b28', brightYellow: '#755200', brightBlue: '#1a4fa8', brightMagenta: '#6a3fb0', brightCyan: '#0d5f6c', brightWhite: '#3a3a40',
  },
  vivid: {
    black: '#3a3a40', red: '#d70015', green: '#1d7331', yellow: '#8a6100', blue: '#0a5fd6', magenta: '#8a2be2', cyan: '#0071a4', white: '#6e6e73',
    brightBlack: '#55555c', brightRed: '#b3000f', brightGreen: '#1d7331', brightYellow: '#8a6100', brightBlue: '#0850b8', brightMagenta: '#7a24d2', brightCyan: '#005e8a', brightWhite: '#3a3a40',
  },
  classic: {
    black: '#272822', red: '#dc322f', green: '#32cd32', yellow: '#ffd700', blue: '#3465a4', magenta: '#d33682', cyan: '#3a96dd', white: '#d3d3d3',
    brightBlack: '#333333', brightRed: '#ff7882', brightGreen: '#3cb371', brightYellow: '#d2691e', brightBlue: '#80baff', brightMagenta: '#d778ff', brightCyan: '#78ffff', brightWhite: '#708090',
  },
};

const selections: Record<ThemeName, Record<AppearancePreset, { selectionBackground: string; selectionInactiveBackground: string }>> = {
  // WindTerm text.selection is AARRGGBB: dige-black 805050FF -> #5050ff at 50%
  // alpha; dige-white 405050FF -> #5050ff at 25% alpha (inactive keeps the 0.8x fade).
  midnight: { windterm: { selectionBackground: '#5050ff80', selectionInactiveBackground: '#5050ff66' }, soft: { selectionBackground: '#3d4a6380', selectionInactiveBackground: '#333a4a66' }, vivid: { selectionBackground: '#36368d', selectionInactiveBackground: '#2a2a5c' }, classic: { selectionBackground: '#80505080', selectionInactiveBackground: '#80505066' } },
  graphite: { windterm: { selectionBackground: '#5050ff80', selectionInactiveBackground: '#5050ff66' }, soft: { selectionBackground: '#46536b80', selectionInactiveBackground: '#3b415266' }, vivid: { selectionBackground: '#3c3c96', selectionInactiveBackground: '#303064' }, classic: { selectionBackground: '#80505080', selectionInactiveBackground: '#80505066' } },
  daylight: { windterm: { selectionBackground: '#5050ff40', selectionInactiveBackground: '#5050ff33' }, soft: { selectionBackground: '#b9c6e080', selectionInactiveBackground: '#c9cede66' }, vivid: { selectionBackground: '#b7c8ef80', selectionInactiveBackground: '#c4cfe066' }, classic: { selectionBackground: '#40505040', selectionInactiveBackground: '#40505026' } },
};

export function terminalTheme(theme: ThemeName = 'midnight', preset: AppearancePreset = 'soft'): ITheme {
  const palette = load(theme, preset);
  const ansi = theme === 'daylight' ? ansiLight[preset] : ansiDark[preset];
  return {
    background: palette.background,
    foreground: palette.foreground,
    cursor: palette.foreground,
    cursorAccent: palette.background,
    ...selections[theme][preset],
    ...ansi,
  };
}

