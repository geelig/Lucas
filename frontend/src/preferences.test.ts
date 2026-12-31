import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultPreferences, dockModules, readPreferences } from './preferences';

describe('panel preferences', () => {
  beforeEach(() => {
    const values = new Map<string, string>();
    vi.stubGlobal('window', { innerWidth: 1440 });
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, String(value)); },
      removeItem: (key: string) => { values.delete(key); },
    });
  });

  it('starts with the session and resource docks visible', () => {
    expect(defaultPreferences.sidebarWidth).toBe(300);
    expect(defaultPreferences.resourceWidth).toBe(300);
    expect(dockModules(defaultPreferences, 'left', true)).toEqual(['sessions']);
    expect(dockModules(defaultPreferences, 'right', true)).toEqual(['resources', 'history']);
  });

  it('uses WindTerm by default, migrates soft once and preserves explicit presets', () => {
    expect(readPreferences()).toMatchObject({ paletteVersion: 4, terminalPalette: 'windterm' });
    localStorage.setItem('lucasterm.preferences', JSON.stringify({ paletteVersion: 2, terminalPalette: 'windterm', theme: 'graphite' }));
    expect(readPreferences()).toMatchObject({ paletteVersion: 4, terminalPalette: 'windterm', theme: 'graphite' });
    localStorage.setItem('lucasterm.preferences', JSON.stringify({ paletteVersion: 3, terminalPalette: 'soft' }));
    expect(readPreferences()).toMatchObject({ paletteVersion: 4, terminalPalette: 'windterm' });
    localStorage.setItem('lucasterm.preferences', JSON.stringify({ paletteVersion: 4, terminalPalette: 'soft' }));
    expect(readPreferences()).toMatchObject({ paletteVersion: 4, terminalPalette: 'soft' });
    localStorage.setItem('lucasterm.preferences', JSON.stringify({ paletteVersion: 3, terminalPalette: 'vivid' }));
    expect(readPreferences().terminalPalette).toBe('vivid');
    localStorage.setItem('lucasterm.preferences', JSON.stringify({ paletteVersion: 3, terminalPalette: 'classic' }));
    expect(readPreferences().terminalPalette).toBe('classic');
    localStorage.setItem('lucasterm.preferences', JSON.stringify({ paletteVersion: 3, terminalPalette: 'bogus' }));
    expect(readPreferences().terminalPalette).toBe('windterm');
  });

  it('restores one-click right-click paste once and keeps later choices', () => {
    expect(defaultPreferences.rightClickPaste).toBe(true);
    expect(defaultPreferences.terminalMenuVersion).toBe(2);
    // v3.4.19 forced the flag off; restore one-click paste once.
    localStorage.setItem('lucasterm.preferences', JSON.stringify({ rightClickPaste: false, terminalMenuVersion: 1 }));
    expect(readPreferences()).toMatchObject({ rightClickPaste: true, terminalMenuVersion: 2 });
    // Explicit picks made after the migration must survive reloads.
    localStorage.setItem('lucasterm.preferences', JSON.stringify({ rightClickPaste: false, terminalMenuVersion: 2 }));
    expect(readPreferences().rightClickPaste).toBe(false);
    localStorage.setItem('lucasterm.preferences', JSON.stringify({ rightClickPaste: true, terminalMenuVersion: 2 }));
    expect(readPreferences().rightClickPaste).toBe(true);
  });

  it('migrates legacy default widths without narrowing custom sizes', () => {
    localStorage.setItem('lucasterm.preferences', JSON.stringify({ sidebarWidth: 280, resourceWidth: 540 }));
    expect(readPreferences().sidebarWidth).toBe(220);
    expect(readPreferences().resourceWidth).toBe(300);
    localStorage.setItem('lucasterm.preferences', JSON.stringify({ sidebarWidth: 360, resourceWidth: 420 }));
    expect(readPreferences().sidebarWidth).toBe(360);
    expect(readPreferences().resourceWidth).toBe(420);
    localStorage.setItem('lucasterm.preferences', JSON.stringify({ panelLayoutVersion: 2, sidebarWidth: 280, resourceWidth: 320 }));
    expect(readPreferences().sidebarWidth).toBe(280);
    expect(readPreferences().resourceWidth).toBe(320);
  });

  it('places each enabled module on its configured side', () => {
    const preferences = {
      ...defaultPreferences,
      sidebarOpen: true,
      resourcePanelOpen: true,
      historyPanelEnabled: true,
      sessionDock: 'right' as const,
      filePanelOpen: true,
      filePanelDock: 'right' as const,
      resourceDock: 'left' as const,
      historyDock: 'left' as const,
    };
    expect(dockModules(preferences, 'left', true)).toEqual(['resources', 'history']);
    expect(dockModules(preferences, 'right', true)).toEqual(['sessions', 'files']);
    expect(dockModules(preferences, 'right', false)).toEqual(['sessions']);
  });

  it('keeps vertical font sizing unchanged while widening terminal columns', () => {
    expect(defaultPreferences.fontSize).toBe(13);
    localStorage.setItem('lucasterm.preferences', JSON.stringify({ fontSize: 14 }));
    expect(readPreferences().fontSize).toBe(13);
    localStorage.setItem('lucasterm.preferences', JSON.stringify({ fontSize: 16 }));
    expect(readPreferences().fontSize).toBe(16);
  });

  it('relaxes the old default spacing on both axes once and preserves explicit picks', () => {
    expect(defaultPreferences.terminalLineHeight).toBe(1.3);
    expect(defaultPreferences.terminalLetterSpacing).toBe(0.5);
    expect(readPreferences().terminalLineHeight).toBe(1.3);
    expect(readPreferences().terminalLetterSpacing).toBe(0.5);
    localStorage.setItem('lucasterm.preferences', JSON.stringify({ terminalLineHeight: 1.15 }));
    expect(readPreferences()).toMatchObject({ spacingVersion: 2, terminalLineHeight: 1.3, terminalLetterSpacing: 0.5 });
    localStorage.setItem('lucasterm.preferences', JSON.stringify({ spacingVersion: 1, terminalLineHeight: 1.25 }));
    expect(readPreferences()).toMatchObject({ spacingVersion: 2, terminalLineHeight: 1.3, terminalLetterSpacing: 0.5 });
    localStorage.setItem('lucasterm.preferences', JSON.stringify({ spacingVersion: 2, terminalLineHeight: 1.15, terminalLetterSpacing: 0 }));
    expect(readPreferences().terminalLineHeight).toBe(1.15);
    expect(readPreferences().terminalLetterSpacing).toBe(0);
    localStorage.setItem('lucasterm.preferences', JSON.stringify({ spacingVersion: 2, terminalLineHeight: 1.3, terminalLetterSpacing: 1 }));
    expect(readPreferences().terminalLineHeight).toBe(1.3);
    expect(readPreferences().terminalLetterSpacing).toBe(1);
    localStorage.setItem('lucasterm.preferences', JSON.stringify({ spacingVersion: 2, terminalLineHeight: 2, terminalLetterSpacing: 3 }));
    expect(readPreferences().terminalLineHeight).toBe(1.3);
    expect(readPreferences().terminalLetterSpacing).toBe(0.5);
  });
});
