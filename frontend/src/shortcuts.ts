export type ShortcutActionId =
  | 'palette' | 'newConnection' | 'closeTab' | 'find'
  | 'toggleSessions' | 'toggleFiles' | 'commandCenter' | 'splitRight'
  | 'splitDown' | 'recording' | 'nextTab' | 'fullscreen' | 'settings';

export interface ShortcutAction {
  id: ShortcutActionId;
  label: string;
  defaultBinding: string;
  /** Actions that keep working while a dialog or the palette is open. */
  worksInModal?: boolean;
}

export const SHORTCUT_ACTIONS: ShortcutAction[] = [
  { id: 'palette', label: '快捷操作', defaultBinding: 'mod+k' },
  { id: 'newConnection', label: '新建连接', defaultBinding: 'mod+n' },
  { id: 'closeTab', label: '关闭标签页', defaultBinding: 'mod+w' },
  { id: 'find', label: '终端搜索', defaultBinding: 'mod+f' },
  { id: 'toggleSessions', label: '显示或隐藏连接库', defaultBinding: 'mod+b' },
  { id: 'toggleFiles', label: '显示或隐藏文件', defaultBinding: 'mod+j' },
  { id: 'commandCenter', label: '发送命令', defaultBinding: 'mod+enter' },
  { id: 'splitRight', label: '向右分屏', defaultBinding: 'mod+\\' },
  { id: 'splitDown', label: '向下分屏', defaultBinding: 'mod+shift+\\' },
  { id: 'recording', label: '开始或停止录制', defaultBinding: 'mod+r' },
  { id: 'nextTab', label: '切换标签页', defaultBinding: 'ctrl+tab', worksInModal: true },
  { id: 'fullscreen', label: '全屏', defaultBinding: 'f11', worksInModal: true },
  { id: 'settings', label: '打开设置', defaultBinding: 'mod+,' },
];

export interface ShortcutPreferences {
  shortcutsEnabled?: boolean;
  shortcutBindings?: Record<string, string>;
}

interface ParsedBinding {
  mod: boolean;
  ctrl: boolean;
  shift: boolean;
  alt: boolean;
  key: string;
}

const KEY_ALIASES: Record<string, string> = {
  esc: 'escape',
  return: 'enter',
  ' ': 'space',
  spacebar: 'space',
  arrowup: 'up',
  arrowdown: 'down',
  arrowleft: 'left',
  arrowright: 'right',
  del: 'delete',
  plus: '+',
};

/** Keys that may be bound without a modifier without breaking normal typing. */
const BARE_KEYS = new Set(['tab', 'enter', 'up', 'down', 'left', 'right', 'home', 'end', 'pageup', 'pagedown', 'backspace', 'delete']);

export function normalizeKey(key: string): string {
  const lower = key.toLowerCase();
  return KEY_ALIASES[lower] ?? lower;
}

export function parseBinding(binding: string): ParsedBinding | null {
  if (!binding || !binding.trim()) return null;
  const parts = binding.toLowerCase().split('+').map((part) => part.trim());
  const parsed: ParsedBinding = { mod: false, ctrl: false, shift: false, alt: false, key: '' };
  for (const part of parts) {
    if (part === 'mod' || part === 'cmd' || part === 'meta') parsed.mod = true;
    else if (part === 'ctrl' || part === 'control') parsed.ctrl = true;
    else if (part === 'shift') parsed.shift = true;
    else if (part === 'alt' || part === 'opt' || part === 'option') parsed.alt = true;
    else if (part === '') parsed.key = '+';
    else parsed.key = normalizeKey(part);
  }
  return parsed.key ? parsed : null;
}

export function isMacPlatform(): boolean {
  if (typeof navigator === 'undefined') return true;
  return /mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent || '');
}

export function eventMatchesBinding(event: KeyboardEvent, binding: string, mac = isMacPlatform()): boolean {
  const parsed = parseBinding(binding);
  if (!parsed) return false;
  // Off macOS both tokens refer to the physical Control key.
  if (!mac && parsed.ctrl && !parsed.mod) { parsed.ctrl = false; parsed.mod = true; }
  // Stored tokens stay literal: 'mod' is Command on macOS and Ctrl elsewhere,
  // while 'ctrl' always means the physical Control key. Events are translated
  // into the same vocabulary so recorded combos match on every platform.
  const mod = mac ? event.metaKey : event.ctrlKey;
  const ctrl = mac ? event.ctrlKey : false;
  if (parsed.mod !== mod || parsed.ctrl !== ctrl || parsed.alt !== event.altKey) return false;
  // Tab cycling treats Shift as a direction flag, so both Tab and Shift+Tab
  // match the same binding.
  if (parsed.key !== 'tab' && parsed.shift !== event.shiftKey) return false;
  return normalizeKey(event.key) === parsed.key;
}

export function bindingFromEvent(event: KeyboardEvent, mac = isMacPlatform()): string | null {
  if (['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) return null;
  const key = normalizeKey(event.key);
  if (key === 'escape') return 'escape';
  const parts: string[] = [];
  if (mac) {
    if (event.metaKey) parts.push('mod');
    if (event.ctrlKey) parts.push('ctrl');
  } else if (event.ctrlKey) {
    parts.push('mod');
  }
  if (event.altKey) parts.push('alt');
  if (event.shiftKey) parts.push('shift');
  if (!parts.length && key.length === 1 && !/^f\d{1,2}$/.test(key) && !BARE_KEYS.has(key)) return null;
  parts.push(key);
  return parts.join('+');
}

const MAC_SYMBOLS: Record<string, string> = { mod: '⌘', ctrl: '⌃', alt: '⌥', shift: '⇧' };
const KEY_LABELS: Record<string, string> = {
  enter: '↵', escape: 'Esc', tab: 'Tab', space: '空格',
  up: '↑', down: '↓', left: '←', right: '→',
  backspace: '⌫', delete: '⌦',
};

export function formatBinding(binding: string, mac = isMacPlatform()): string {
  const parsed = parseBinding(binding);
  if (!parsed) return '';
  const parts: string[] = [];
  const push = (token: 'mod' | 'ctrl' | 'alt' | 'shift') => {
    if (!parsed[token]) return;
    parts.push(mac ? MAC_SYMBOLS[token] : ({ mod: 'Ctrl', ctrl: 'Ctrl', alt: 'Alt', shift: 'Shift' } as const)[token]);
  };
  push('mod'); push('ctrl'); push('alt'); push('shift');
  const key = parsed.key;
  parts.push(KEY_LABELS[key] ?? (/^f\d{1,2}$/.test(key) ? key.toUpperCase() : key.length === 1 ? key.toUpperCase() : key.charAt(0).toUpperCase() + key.slice(1)));
  return parts.join(mac ? ' ' : ' + ');
}

/** '' disables a single action; a missing entry falls back to its default. */
export function resolveBinding(action: ShortcutAction, preferences: ShortcutPreferences): string {
  const value = preferences.shortcutBindings?.[action.id];
  return typeof value === 'string' ? value : action.defaultBinding;
}

export function matchShortcut(event: KeyboardEvent, preferences: ShortcutPreferences, mac = isMacPlatform()): ShortcutAction | null {
  if (preferences.shortcutsEnabled === false) return null;
  for (const action of SHORTCUT_ACTIONS) {
    const binding = resolveBinding(action, preferences);
    if (binding && eventMatchesBinding(event, binding, mac)) return action;
  }
  return null;
}
