import type { Preferences } from './types';
import { DEFAULT_HIGH_RISK_RULES } from './terminalInputGuard';
import { readStored } from './storage';

export type PanelSide = 'left' | 'right';
export type PanelModule = 'sessions' | 'files' | 'resources' | 'history';

export const defaultPreferences: Preferences = {
  theme: 'midnight',
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
  fontSize: 13,
  sessionDock: 'left',
  filePanelDock: 'left',
  filePanelOpen: false,
  sidebarOpen: true,
  showTimestamps: true,
  terminalPalette: 'windterm',
  resourcePanelOpen: true,
  resourceDock: 'right',
  historyDock: 'right',
  collapseGroups: true,
  followCwd: true,
  systemIcons: true,
  rememberPasswords: true,
  zmodemEnabled: true,
  selectCopy: true,
  rightClickPaste: true,
  exportAskPath: true,
  highContrastFiles: true,
  pasteWarning: true,
  commandGuard: true,
  commandRules: DEFAULT_HIGH_RISK_RULES,
  commandPanelOpen: true,
  commandPanelTab: 'saved',
  historyPanelEnabled: true,
  defaultShell: '/bin/zsh',
  defaultDirectory: '~',
  defaultSSHPort: 22,
  defaultUsername: '',
  paletteVersion: 4,
  panelLayoutVersion: 3,
  spacingVersion: 2,
  terminalMenuVersion: 2,
  sidebarWidth: 300,
  fileWidth: 240,
  resourceWidth: 300,
  fileBottomHeight: 260,
  resourceMetrics: true,
  metricsInterval: 5,
  resourceWarnings: true,
  resourceCpuWarn: 80,
  resourceMemoryWarn: 85,
  semanticColors: true,
  outputFolding: true,
  vimEnhancedColors: true,
  compactBlankLines: true,
  preserveScrollback: true,
  terminalLineHeight: 1.3,
  terminalLetterSpacing: 0.5,
  shortcutsEnabled: true,
  shortcutBindings: {},
};

export function readPreferences(): Preferences {
  try {
    const saved = JSON.parse(readStored('preferences') || '{}') as Partial<Preferences>;
    const merged: Preferences = {
      ...defaultPreferences,
      ...saved,
      sidebarOpen: saved.sidebarOpen ?? defaultPreferences.sidebarOpen,
    };
    // v3.4.19 forced rightClickPaste=false with no visible toggle, silently
    // removing one-click paste. Restore it as the default once; explicit
    // picks made after this migration survive. Menu mode still owns the
    // tab strip (clone / find / close).
    if (saved.terminalMenuVersion !== 2) {
      merged.rightClickPaste = true;
      merged.terminalMenuVersion = 2;
    }
    // The short-lived 14px migration increased vertical density. ll column
    // alignment comes from preserving the server's own padding; uniform
    // letter spacing widens every cell equally, so the grid stays exact.
    if (saved.fontSize === 14) merged.fontSize = 13;
    // The old default lacked ui-monospace, so WKWebView fell back to Courier
    // wherever SF Mono is not installed by name. Upgrade untouched defaults.
    if (!saved.fontFamily || saved.fontFamily === 'SFMono-Regular, Menlo, monospace') merged.fontFamily = defaultPreferences.fontFamily;
    if (!['windterm', 'soft', 'vivid', 'classic'].includes(merged.terminalPalette)) merged.terminalPalette = 'windterm';
    if (saved.paletteVersion !== 4) {
      if (merged.terminalPalette !== 'vivid' && merged.terminalPalette !== 'classic') merged.terminalPalette = 'windterm';
      merged.paletteVersion = 4;
    }
    if (saved.panelLayoutVersion === undefined || saved.panelLayoutVersion < 2) {
      if (saved.sidebarWidth === 280) merged.sidebarWidth = 220;
      if (saved.resourceWidth === 320 || saved.resourceWidth === 540) merged.resourceWidth = 300;
    }
    if (saved.panelLayoutVersion !== 3) {
      merged.panelLayoutVersion = 3;
    }
    merged.sidebarWidth = Math.max(220, merged.sidebarWidth || 220);
    merged.resourceWidth = Math.max(300, merged.resourceWidth || 300);
    if (saved.spacingVersion !== 2) {
      // The 1.15/1.25 line-height tiers with zero letter spacing still felt
      // cramped on both axes. Relax both once; explicit picks made after
      // this migration are preserved.
      if (merged.terminalLineHeight === 1.15 || merged.terminalLineHeight === 1.25) merged.terminalLineHeight = 1.3;
      merged.terminalLetterSpacing = 0.5;
      merged.spacingVersion = 2;
    }
    if (![1, 1.15, 1.25, 1.3].includes(merged.terminalLineHeight)) merged.terminalLineHeight = 1.3;
    if (![0, 0.5, 1].includes(merged.terminalLetterSpacing)) merged.terminalLetterSpacing = 0.5;
    merged.shortcutsEnabled = saved.shortcutsEnabled ?? true;
    merged.shortcutBindings = saved.shortcutBindings && typeof saved.shortcutBindings === 'object' ? { ...saved.shortcutBindings } : {};
    return merged;
  } catch {
    return { ...defaultPreferences };
  }
}

export function dockModules(preferences: Preferences, side: PanelSide, hasActiveSession: boolean): PanelModule[] {
  const modules: PanelModule[] = [];
  if (preferences.sidebarOpen && preferences.sessionDock === side) modules.push('sessions');
  if (preferences.filePanelOpen && hasActiveSession && preferences.filePanelDock === side) modules.push('files');
  if (preferences.resourcePanelOpen && preferences.resourceDock === side) modules.push('resources');
  if (preferences.historyPanelEnabled && preferences.historyDock === side) modules.push('history');
  return modules;
}
