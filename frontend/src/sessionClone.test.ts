import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8');
const tabs = read('./hooks/useSessionTabs.ts');
const workspace = read('./components/Workspace.tsx');
const view = read('./components/TerminalView.tsx');
const sidebar = read('./components/Sidebar.tsx');
const backend = read('./backend.ts');
const app = read('./App.tsx');

describe('double-click opens parallel session windows', () => {
  it('forces a brand-new dial on every completed double-click', () => {
    expect(sidebar).toContain("props.onOpen(profile, { forceNew: true })");
    expect(tabs).toContain("options?: { forceNew?: boolean }");
    expect(tabs).toContain('if (existing && !options?.forceNew)');
  });

  it('keeps concurrent dials of the same profile independent', () => {
    const body = tabs.slice(tabs.indexOf('const openProfile'), tabs.indexOf('const cloneSession'));
    expect(body).toContain('const key = options?.forceNew ?');
    expect(body).toContain('openingProfiles.current.add(key)');
    expect(body).toContain('openingProfiles.current.delete(key)');
    expect(body).not.toContain('openingProfiles.current.add(profile.id)');
  });

  it('keeps Enter and palette activation reusing the live session', () => {
    expect(sidebar).toContain('props.onOpen(profile);');
    expect(app).toContain('onOpen={(profile, options) => void openProfile(profile, options)}');
  });
});

describe('terminal right-click menu can clone the session', () => {
  it('clones through the backend session API, not the saved profile', () => {
    expect(backend).toContain('App.CloneSession(id, cols, rows)');
    const body = tabs.slice(tabs.indexOf('const cloneSession'), tabs.indexOf('// Reconnect'));
    expect(body).toContain('await backend.cloneSession(sessionId, profile)');
    expect(body).toContain('addSessionTab(');
    expect(app).toContain('onClone={(sessionId) => void cloneSession(sessionId)}');
  });

  it('shows clone, paste, find and close in the terminal context menu', () => {
    expect(workspace).toContain('props.onClone(terminalMenu.sessionId!)');
    expect(workspace).toContain('克隆终端');
    expect(workspace).toContain('粘贴');
    expect(workspace).toContain('在终端中查找');
    expect(workspace).toContain('关闭此会话');
    expect(workspace).toContain('onContextMenu={(event) => { event.preventDefault(); setTerminalMenu(');
  });

  it('right-click pastes by default and opens the menu when the toggle is off', () => {
    expect(view).toContain('preferencesRef.current.rightClickPaste');
    expect(view).toContain('term.paste(value)');
    expect(view).toContain('onContextMenu(event);');
    expect(view).toContain('paste: () => {');
  });

  it('adds clone and find to the tab-strip right-click menu', () => {
    expect(workspace).toContain('setTerminalMenu({ tabId: tab.id, sessionId: tab.activeSessionId || tab.sessionIds[0]');
    expect(workspace).toContain('关闭标签页');
    expect(workspace).toContain('关闭其他标签页');
    expect(workspace).toContain('关闭全部标签页');
    expect(workspace).not.toContain('setTabMenu(');
  });
});
