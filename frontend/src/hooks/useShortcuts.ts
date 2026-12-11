import { useEffect, type Dispatch, type SetStateAction } from 'react';
import type { Preferences, Session, WorkTab } from '../types';
import type { ProfileEditor } from '../appTypes';
import type { PanelModule, PanelSide } from '../preferences';
import { matchShortcut } from '../shortcuts';

interface ShortcutsOptions {
  preferences: Preferences;
  activeSession?: Session;
  activeTabId: string;
  tabs: WorkTab[];
  closeTab: (id: string) => void;
  fullscreen: () => Promise<void>;
  split: (direction: WorkTab['split']) => Promise<void>;
  toggleRecording: () => Promise<void>;
  toggleFilePanel: () => void;
  revealModule: (module: PanelModule, side: PanelSide) => void;
  setActiveTabId: Dispatch<SetStateAction<string>>;
  setShowPalette: Dispatch<SetStateAction<boolean>>;
  setProfileEditor: Dispatch<SetStateAction<ProfileEditor | undefined>>;
  setPreferences: Dispatch<SetStateAction<Preferences>>;
  setShowCommand: Dispatch<SetStateAction<boolean>>;
  setShowSettings: Dispatch<SetStateAction<boolean>>;
}

/**
 * Global keyboard shortcut dispatcher. Registered once per relevant state
 * change, after the metrics effect and before the panel-module corrections.
 */
export function useShortcuts({
  preferences, activeSession, activeTabId, tabs, closeTab, fullscreen, split, toggleRecording,
  toggleFilePanel, revealModule, setActiveTabId, setShowPalette, setProfileEditor, setPreferences,
  setShowCommand, setShowSettings,
}: ShortcutsOptions) {
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const action = matchShortcut(event, preferences);
      if (!action) return;
      if (!action.worksInModal && document.querySelector('.modal-backdrop, .palette-backdrop')) return;
      switch (action.id) {
        case 'fullscreen': event.preventDefault(); void fullscreen(); return;
        case 'nextTab': {
          event.preventDefault();
          const index = tabs.findIndex((tab) => tab.id === activeTabId);
          if (tabs.length) {
            const offset = event.shiftKey ? -1 : 1;
            setActiveTabId(tabs[(index + offset + tabs.length) % tabs.length].id);
          }
          return;
        }
        case 'palette': event.preventDefault(); setShowPalette(true); return;
        case 'newConnection': event.preventDefault(); setProfileEditor({}); return;
        case 'toggleSessions': {
          event.preventDefault();
          const opening = !preferences.sidebarOpen;
          setPreferences((value) => ({ ...value, sidebarOpen: opening }));
          if (opening) revealModule('sessions', preferences.sessionDock);
          return;
        }
        case 'toggleFiles': if (activeSession) { event.preventDefault(); toggleFilePanel(); } return;
        case 'closeTab': if (activeTabId) { event.preventDefault(); closeTab(activeTabId); } return;
        case 'find': if (activeSession) { event.preventDefault(); document.querySelector<HTMLButtonElement>('[aria-label^="在终端中查找"]')?.click(); } return;
        case 'recording': if (activeSession) { event.preventDefault(); void toggleRecording(); } return;
        case 'commandCenter': event.preventDefault(); setShowCommand(true); return;
        case 'splitRight': event.preventDefault(); void split('vertical'); return;
        case 'splitDown': event.preventDefault(); void split('horizontal'); return;
        case 'settings': event.preventDefault(); setShowSettings(true); return;
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [activeSession, activeTabId, closeTab, fullscreen, split, tabs, toggleRecording, preferences, revealModule]);
}
