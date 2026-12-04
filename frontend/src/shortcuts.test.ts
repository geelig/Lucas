import { describe, expect, it } from 'vitest';
import {
  SHORTCUT_ACTIONS, bindingFromEvent, eventMatchesBinding, formatBinding,
  matchShortcut, parseBinding, resolveBinding,
} from './shortcuts';

const key = (init: Partial<KeyboardEvent>): KeyboardEvent => ({
  key: '', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...init,
} as KeyboardEvent);

describe('shortcut definitions', () => {
  it('exposes every action with a unique, parseable default binding', () => {
    expect(SHORTCUT_ACTIONS.length).toBe(13);
    const bindings = SHORTCUT_ACTIONS.map((action) => action.defaultBinding);
    expect(new Set(bindings).size).toBe(bindings.length);
    for (const binding of bindings) expect(parseBinding(binding)).not.toBeNull();
    expect(SHORTCUT_ACTIONS.find((action) => action.id === 'fullscreen')?.defaultBinding).toBe('f11');
    expect(SHORTCUT_ACTIONS.find((action) => action.id === 'nextTab')?.worksInModal).toBe(true);
  });
});

describe('binding matching', () => {
  it('matches Command combos on macOS and Ctrl combos elsewhere', () => {
    expect(eventMatchesBinding(key({ key: 'k', metaKey: true }), 'mod+k', true)).toBe(true);
    expect(eventMatchesBinding(key({ key: 'k', ctrlKey: true }), 'mod+k', true)).toBe(false);
    expect(eventMatchesBinding(key({ key: 'k', ctrlKey: true }), 'mod+k', false)).toBe(true);
    expect(eventMatchesBinding(key({ key: 'Tab', ctrlKey: true }), 'ctrl+tab', true)).toBe(true);
    expect(eventMatchesBinding(key({ key: 'Tab', ctrlKey: true }), 'ctrl+tab', false)).toBe(true);
  });

  it('requires an exact Shift state except for tab cycling', () => {
    expect(eventMatchesBinding(key({ key: '\\', metaKey: true, shiftKey: true }), 'mod+\\', true)).toBe(false);
    expect(eventMatchesBinding(key({ key: '\\', metaKey: true, shiftKey: true }), 'mod+shift+\\', true)).toBe(true);
    expect(eventMatchesBinding(key({ key: 'Tab', ctrlKey: true, shiftKey: true }), 'ctrl+tab', true)).toBe(true);
  });

  it('matches bare function keys and rejects empty bindings', () => {
    expect(eventMatchesBinding(key({ key: 'F11' }), 'f11', true)).toBe(true);
    expect(eventMatchesBinding(key({ key: 'F11', metaKey: true }), 'f11', true)).toBe(false);
    expect(eventMatchesBinding(key({ key: 'k', metaKey: true }), '', true)).toBe(false);
  });
});

describe('preference-aware matching', () => {
  it('honours custom bindings, per-action disable and the master switch', () => {
    const event = key({ key: 'p', metaKey: true });
    expect(matchShortcut(event, {}, true)?.id).toBeUndefined();
    expect(matchShortcut(event, { shortcutBindings: { palette: 'mod+p' } }, true)?.id).toBe('palette');
    expect(matchShortcut(key({ key: 'k', metaKey: true }), { shortcutBindings: { palette: '' } }, true)).toBeNull();
    expect(matchShortcut(key({ key: 'F11' }), { shortcutsEnabled: false }, true)).toBeNull();
    expect(matchShortcut(key({ key: 'F11' }), {}, true)?.id).toBe('fullscreen');
  });

  it('resolves missing entries to defaults and keeps explicit disables', () => {
    const fullscreen = SHORTCUT_ACTIONS.find((action) => action.id === 'fullscreen')!;
    expect(resolveBinding(fullscreen, {})).toBe('f11');
    expect(resolveBinding(fullscreen, { shortcutBindings: { fullscreen: '' } })).toBe('');
    expect(resolveBinding(fullscreen, { shortcutBindings: { fullscreen: 'mod+u' } })).toBe('mod+u');
  });
});

describe('recording new bindings', () => {
  it('ignores lone modifiers and unmodified typing keys', () => {
    expect(bindingFromEvent(key({ key: 'Meta', metaKey: true }), true)).toBeNull();
    expect(bindingFromEvent(key({ key: 'a' }), true)).toBeNull();
    expect(bindingFromEvent(key({ key: 'Escape' }), true)).toBe('escape');
  });

  it('records combos and bare function keys across platforms', () => {
    expect(bindingFromEvent(key({ key: 'F11' }), true)).toBe('f11');
    expect(bindingFromEvent(key({ key: '\\', metaKey: true, shiftKey: true }), true)).toBe('mod+shift+\\');
    expect(bindingFromEvent(key({ key: 'p', ctrlKey: true, shiftKey: true }), false)).toBe('mod+shift+p');
    expect(bindingFromEvent(key({ key: 'Tab', ctrlKey: true }), true)).toBe('ctrl+tab');
  });
});

describe('display formatting', () => {
  it('renders mac symbols and cross-platform names', () => {
    expect(formatBinding('mod+k', true)).toBe('⌘ K');
    expect(formatBinding('mod+shift+\\', true)).toBe('⌘ ⇧ \\');
    expect(formatBinding('ctrl+tab', true)).toBe('⌃ Tab');
    expect(formatBinding('f11', true)).toBe('F11');
    expect(formatBinding('mod+enter', true)).toBe('⌘ ↵');
    expect(formatBinding('mod+k', false)).toBe('Ctrl + K');
    expect(formatBinding('', true)).toBe('');
  });
});
