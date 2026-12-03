import type { Preferences } from './types';
import { DEFAULT_HIGH_RISK_RULES } from './terminalInputGuard';
import { readStored } from './storage';

export type PanelSide = 'left' | 'right';
export type PanelModule = 'sessions' | 'files' | 'resources' | 'history';

export const defaultPreferences: Preferences = {
  theme: 'midnight',
  fontFamily: 'SFMono-Regular, Menlo, monospace',
  fontSize: 13,
  sessionDock: 'left',
  filePanelDock: 'left',
  filePanelOpen: false,
  sidebarOpen: true,
  showTimestamps: true,
  terminalPalette: 'soft',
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
  paletteVersion: 3,
  panelLayoutVersion: 2,
  spacingVersion: 1,
  sidebarWidth: 220,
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
  terminalLineHeight: 1.25,
};

export function readPreferences(): Preferences {
  try {
    const saved = JSON.parse(readStored('preferences') || '{}') as Partial<Preferences>;
    const merged: Preferences = {
      ...defaultPreferences,
      ...saved,
      sidebarOpen: saved.sidebarOpen ?? window.innerWidth > 860,
    };
    // The short-lived 14px migration increased vertical density. The terminal
    // uses the standard cell grid; ll column alignment comes from preserving
    // the server's own padding, not from extra letter spacing.
    if (saved.fontSize === 14) merged.fontSize = 13;
    if (saved.paletteVersion !== 3 || !['soft', 'vivid', 'classic'].includes(merged.terminalPalette)) { merged.terminalPalette = 'soft'; merged.paletteVersion = 3; }
    if (saved.panelLayoutVersion !== 2) {
      if (saved.sidebarWidth === 280) merged.sidebarWidth = 220;
      if (saved.resourceWidth === 320 || saved.resourceWidth === 540) merged.resourceWidth = 300;
      merged.panelLayoutVersion = 2;
    }
    merged.sidebarWidth = Math.max(220, merged.sidebarWidth || 220);
    merged.resourceWidth = Math.max(300, merged.resourceWidth || 300);
    if (saved.spacingVersion !== 1) {
      // The old 1.15 default felt cramped; move it to the relaxed 1.25 tier
      // once. Explicit picks made after this migration are preserved.
      if (merged.terminalLineHeight === 1.15) merged.terminalLineHeight = 1.25;
      merged.spacingVersion = 1;
    }
    if (![1, 1.15, 1.25, 1.3].includes(merged.terminalLineHeight)) merged.terminalLineHeight = 1.25;
    return merged;
  } catch {
    return { ...defaultPreferences, sidebarOpen: window.innerWidth > 860 };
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
