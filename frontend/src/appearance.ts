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
}

export type AppearancePreset = 'soft' | 'vivid' | 'classic';

export const APPEARANCE_STORAGE_KEY = 'appearance';

const themeBase: Record<ThemeName, { background: string; foreground: string }> = {
  midnight: { background: '#1b1b1e', foreground: '#f0f0f2' },
  graphite: { background: '#202124', foreground: '#f1f1f3' },
  daylight: { background: '#f5f5f7', foreground: '#252529' },
};

// Verbatim reference terminal surface, kept separate from the tuned themes.
const classicBase: Record<ThemeName, { background: string; foreground: string }> = {
  midnight: { background: '#1c1c1c', foreground: '#f8f8f2' },
  graphite: { background: '#1c1c1c', foreground: '#f8f8f2' },
  daylight: { background: '#ffffff', foreground: '#333333' },
};

type SemanticRoles = Omit<CustomAppearance, 'background' | 'foreground' | 'fileName' | 'historyTimestamp'>;

// Low-saturation roles tuned for the dark surfaces; every role keeps >= 4.5:1 contrast.
const softDark: SemanticRoles = {
  permission: '#b78fd6', permissionRead: '#8fb0e8', permissionWrite: '#d4af6e', permissionExecute: '#e08585', permissionDash: '#9ec49a',
  owner: '#bda4e3', group: '#bda4e3', size: '#bda4e3', date: '#9ec49a', dateDay: '#8fb0e8', dateYear: '#bda4e3',
  fileDirectory: '#8fb0e8', fileArchive: '#e39aa7', fileExecutable: '#9ec49a', fileSymlink: '#8cc7cf', fileDocument: '#d6c98f', fileSource: '#d4af6e', fileMedia: '#bda4e3',
  promptUser: '#a3c98f', promptHost: '#8cc7cf', promptPath: '#d6c98f', currentTimestamp: '#e39aa7',
  command: '#a3c98f', option: '#d6c98f', error: '#e08585', warning: '#d4af6e', success: '#9ec49a', info: '#8cc7cf',
  number: '#bda4e3', path: '#8fb0e8', url: '#8cc7cf', string: '#d6c98f', keyword: '#b78fd6', muted: '#9a9aa2',
};

// Higher-energy alternative preset, still contrast-checked on both dark surfaces.
const vividDark: SemanticRoles = {
  permission: '#c76cee', permissionRead: '#63a0ee', permissionWrite: '#dda01d', permissionExecute: '#ff4149', permissionDash: '#9ee900',
  owner: '#c088ff', group: '#c088ff', size: '#c088ff', date: '#9ee900', dateDay: '#63a0ee', dateYear: '#c088ff',
  fileDirectory: '#63a0ee', fileArchive: '#f92672', fileExecutable: '#9ee900', fileSymlink: '#66d9ef', fileDocument: '#e6db74', fileSource: '#dda01d', fileMedia: '#c088ff',
  promptUser: '#a6e22e', promptHost: '#66d9ef', promptPath: '#e6db74', currentTimestamp: '#f92672',
  command: '#a6e22e', option: '#e6db74', error: '#f92672', warning: '#dda01d', success: '#9ee900', info: '#66d9ef',
  number: '#c088ff', path: '#63a0ee', url: '#66d9ef', string: '#e6db74', keyword: '#ae81ff', muted: '#888888',
};

const softLight: SemanticRoles = {
  permission: '#7a4fc0', permissionRead: '#1f5fbf', permissionWrite: '#8a6100', permissionExecute: '#c0303f', permissionDash: '#2f7d32',
  owner: '#7a4fc0', group: '#7a4fc0', size: '#7a4fc0', date: '#2f7d32', dateDay: '#1f5fbf', dateYear: '#7a4fc0',
  fileDirectory: '#1f5fbf', fileArchive: '#c0303f', fileExecutable: '#2f7d32', fileSymlink: '#11707f', fileDocument: '#8a6100', fileSource: '#a65a16', fileMedia: '#7a4fc0',
  promptUser: '#2f7d32', promptHost: '#11707f', promptPath: '#8a6100', currentTimestamp: '#c0303f',
  command: '#2f7d32', option: '#8a6100', error: '#c0303f', warning: '#8a6100', success: '#2f7d32', info: '#11707f',
  number: '#7a4fc0', path: '#1f5fbf', url: '#11707f', string: '#8a6100', keyword: '#7a4fc0', muted: '#6e6e73',
};

const vividLight: SemanticRoles = {
  permission: '#8a2be2', permissionRead: '#0a5fd6', permissionWrite: '#8a6100', permissionExecute: '#d70015', permissionDash: '#1d7331',
  owner: '#8944ab', group: '#8944ab', size: '#8944ab', date: '#1d7331', dateDay: '#0a5fd6', dateYear: '#8944ab',
  fileDirectory: '#0a5fd6', fileArchive: '#d70015', fileExecutable: '#1d7331', fileSymlink: '#0071a4', fileDocument: '#8a6100', fileSource: '#c93400', fileMedia: '#8944ab',
  promptUser: '#1d7331', promptHost: '#0071a4', promptPath: '#8a6100', currentTimestamp: '#d70015',
  command: '#1d7331', option: '#8a6100', error: '#d70015', warning: '#8a6100', success: '#1d7331', info: '#0071a4',
  number: '#8944ab', path: '#0a5fd6', url: '#0071a4', string: '#8a6100', keyword: '#8944ab', muted: '#6e6e73',
};

// Classic preset: token colors copied unchanged from the reference scheme.
const classicDark: SemanticRoles = {
  permission: '#b267e6', permissionRead: '#6796e6', permissionWrite: '#cd9731', permissionExecute: '#f44747', permissionDash: '#a6e22e',
  owner: '#ba55d6', group: '#ba55d6', size: '#ae81ff', date: '#a6e22e', dateDay: '#ae81ff', dateYear: '#ae81ff',
  fileDirectory: '#e6db74', fileArchive: '#f92672', fileExecutable: '#a6e22e', fileSymlink: '#66d9ef', fileDocument: '#e6db74', fileSource: '#fd971f', fileMedia: '#ba55d6',
  promptUser: '#f8f8f2', promptHost: '#f8f8f2', promptPath: '#f92672', currentTimestamp: '#f92672',
  command: '#66d9ef', option: '#fd971f', error: '#f44747', warning: '#cd9731', success: '#32cd32', info: '#6796e6',
  number: '#ae81ff', path: '#e6db74', url: '#66d9ef', string: '#e6db74', keyword: '#f92672', muted: '#75715e',
};

const classicLight: SemanticRoles = {
  permission: '#b267e6', permissionRead: '#6796e6', permissionWrite: '#cd9731', permissionExecute: '#f44747', permissionDash: '#3cb371',
  owner: '#7a3e9d', group: '#7a3e9d', size: '#dda0dd', date: '#20b2aa', dateDay: '#dda0dd', dateYear: '#dda0dd',
  fileDirectory: '#ff8c00', fileArchive: '#f92672', fileExecutable: '#3cb371', fileSymlink: '#1e90ff', fileDocument: '#ff8c00', fileSource: '#fd971f', fileMedia: '#7a3e9d',
  promptUser: '#333333', promptHost: '#333333', promptPath: '#4b69c6', currentTimestamp: '#f92672',
  command: '#1e90ff', option: '#fd971f', error: '#f44747', warning: '#cd9731', success: '#32cd32', info: '#6796e6',
  number: '#dda0dd', path: '#ff8c00', url: '#66d9ef', string: '#448c27', keyword: '#4b69c6', muted: '#aaaaaa',
};

const historyForeground: Record<ThemeName, Record<AppearancePreset, string>> = {
  midnight: { soft: '#dcdce0', vivid: '#e9e9ec', classic: '#f8f8f2' },
  graphite: { soft: '#e0e0e4', vivid: '#ededf0', classic: '#f8f8f2' },
  daylight: { soft: '#3a3a40', vivid: '#252529', classic: '#333333' },
};

const paletteCache = new Map<string, Readonly<CustomAppearance>>();

export function defaultPalette(theme: ThemeName = 'midnight', preset: AppearancePreset = 'soft'): Readonly<CustomAppearance> {
  const key = `${theme}|${preset}`;
  const cached = paletteCache.get(key);
  if (cached) return cached;
  const base = (preset === 'classic' ? classicBase[theme] : themeBase[theme]) ?? themeBase.midnight;
  const roles = theme === 'daylight'
    ? (preset === 'vivid' ? vividLight : preset === 'classic' ? classicLight : softLight)
    : (preset === 'vivid' ? vividDark : preset === 'classic' ? classicDark : softDark);
  const palette: CustomAppearance = {
    background: base.background,
    foreground: base.foreground,
    ...roles,
    fileName: base.foreground,
    historyTimestamp: historyForeground[theme][preset],
  };
  if (theme === 'graphite' && preset === 'vivid') {
    // #f92672 only reaches 4.4:1 on graphite; lift the red family to keep it legible.
    palette.fileArchive = '#ff4d8d';
    palette.currentTimestamp = '#ff4d8d';
    palette.error = '#ff4d8d';
  }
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
    if (record.version === 2) {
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

const loadCache = new Map<string, { raw: string | null; palette: Readonly<CustomAppearance> }>();

export function load(theme: ThemeName = 'midnight', preset: AppearancePreset = 'soft'): Readonly<CustomAppearance> {
  const defaults = defaultPalette(theme, preset);
  const raw = readStored(APPEARANCE_STORAGE_KEY);
  const key = `${theme}|${preset}`;
  const cached = loadCache.get(key);
  if (cached && cached.raw === raw) return cached.palette;
  const palette = Object.freeze(validate(storedOverrides(raw), defaults));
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
    writeStored(APPEARANCE_STORAGE_KEY, JSON.stringify({ version: 2, overrides }));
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
  soft: {
    black: '#8a8a92', red: '#e08585', green: '#9ec49a', yellow: '#d4af6e', blue: '#8fb0e8', magenta: '#b78fd6', cyan: '#8cc7cf', white: '#dcdce0',
    brightBlack: '#a0a0a8', brightRed: '#eaa3a3', brightGreen: '#b2d4ae', brightYellow: '#e0c48f', brightBlue: '#a9c2ee', brightMagenta: '#c8a8e4', brightCyan: '#a5d5db', brightWhite: '#f4f4f6',
  },
  vivid: {
    black: '#888888', red: '#ff4149', green: '#9ee900', yellow: '#dda01d', blue: '#63a0ee', magenta: '#c76cee', cyan: '#66d9ef', white: '#e9e9ec',
    brightBlack: '#9a9a9a', brightRed: '#ff4d8d', brightGreen: '#a6e22e', brightYellow: '#e6db74', brightBlue: '#819aff', brightMagenta: '#ae81ff', brightCyan: '#8be9fd', brightWhite: '#f8f8f2',
  },
  classic: {
    black: '#333333', red: '#c4265e', green: '#86b42b', yellow: '#d0a500', blue: '#3465a4', magenta: '#8c6bc8', cyan: '#56adbc', white: '#e3e3dd',
    brightBlack: '#666666', brightRed: '#f92672', brightGreen: '#a6e22e', brightYellow: '#9e862f', brightBlue: '#819aff', brightMagenta: '#ae81ff', brightCyan: '#66d9ef', brightWhite: '#f8f8f2',
  },
};

const ansiLight: Record<AppearancePreset, Record<string, string>> = {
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
  midnight: { soft: { selectionBackground: '#3d4a6380', selectionInactiveBackground: '#333a4a66' }, vivid: { selectionBackground: '#36368d', selectionInactiveBackground: '#2a2a5c' }, classic: { selectionBackground: '#80505080', selectionInactiveBackground: '#80505066' } },
  graphite: { soft: { selectionBackground: '#46536b80', selectionInactiveBackground: '#3b415266' }, vivid: { selectionBackground: '#3c3c96', selectionInactiveBackground: '#303064' }, classic: { selectionBackground: '#80505080', selectionInactiveBackground: '#80505066' } },
  daylight: { soft: { selectionBackground: '#b9c6e080', selectionInactiveBackground: '#c9cede66' }, vivid: { selectionBackground: '#b7c8ef80', selectionInactiveBackground: '#c4cfe066' }, classic: { selectionBackground: '#40505040', selectionInactiveBackground: '#40505026' } },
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

