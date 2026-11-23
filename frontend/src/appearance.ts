export interface CustomAppearance {
  background: string;
  foreground: string;
  permission: string;
  owner: string;
  group: string;
  size: string;
  date: string;
  fileName: string;
  promptUser: string;
  promptHost: string;
  promptPath: string;
  currentTimestamp: string;
  historyTimestamp: string;
}

export const APPEARANCE_STORAGE_KEY = 'hamel.appearance';

export const DEFAULT_APPEARANCE: Readonly<CustomAppearance> = Object.freeze({
  background: '#1c1c1c',
  foreground: '#f8f8f2',
  permission: '#ff6188',
  owner: '#a6e22e',
  group: '#5fd7c0',
  size: '#ffb454',
  date: '#da70d6',
  fileName: '#7fb4ff',
  promptUser: '#a6e22e',
  promptHost: '#5fd7c0',
  promptPath: '#e6db74',
  currentTimestamp: '#ff6188',
  historyTimestamp: '#f8f8f2',
});

export const defaultAppearance: CustomAppearance = { ...DEFAULT_APPEARANCE };

const roles = Object.keys(DEFAULT_APPEARANCE) as (keyof CustomAppearance)[];
const colorPattern = /^#[0-9a-f]{6}$/i;

export function validate(value: unknown): CustomAppearance {
  const source = value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
  const appearance = { ...DEFAULT_APPEARANCE };
  for (const role of roles) {
    const color = source[role];
    if (typeof color === 'string' && colorPattern.test(color)) appearance[role] = color.toLowerCase();
  }
  return appearance;
}

export function colorForRole(role: keyof CustomAppearance, value?: unknown): string {
  if (!roles.includes(role)) return DEFAULT_APPEARANCE.foreground;
  const input = value === undefined ? load() : value;
  const source = input && typeof input === 'object' && !Array.isArray(input)
    ? input as Record<string, unknown>
    : {};
  const color = source[role];
  return typeof color === 'string' && colorPattern.test(color)
    ? color.toLowerCase()
    : DEFAULT_APPEARANCE[role];
}

export function load(): CustomAppearance {
  try {
    const stored = globalThis.localStorage?.getItem(APPEARANCE_STORAGE_KEY);
    return stored ? validate(JSON.parse(stored)) : { ...DEFAULT_APPEARANCE };
  } catch {
    return { ...DEFAULT_APPEARANCE };
  }
}

export function save(value: unknown): CustomAppearance {
  const appearance = validate(value);
  try {
    globalThis.localStorage?.setItem(APPEARANCE_STORAGE_KEY, JSON.stringify(appearance));
  } catch {
    // The validated value remains usable when storage is unavailable.
  }
  return appearance;
}

export function apply(value: unknown = load(), target?: HTMLElement): CustomAppearance {
  const appearance = validate(value);
  const root = target ?? (typeof document === 'undefined' ? undefined : document.documentElement);
  if (root) {
    root.style.setProperty('--terminal', appearance.background);
    root.style.setProperty('--bg', appearance.background);
    root.style.setProperty('--text', appearance.foreground);
    for (const role of roles) {
      const cssName = role.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
      root.style.setProperty(`--custom-${cssName}`, appearance[role]);
    }
  }
  return appearance;
}
