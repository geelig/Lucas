import { useCallback, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { backend } from '../backend';
import type { Preferences, Profile, Session, Snapshot, WorkTab } from '../types';
import { uid } from '../utils';
import { errorText } from '../appHelpers';
import type { PanelModule, PanelSide } from '../preferences';

interface SessionTabsOptions {
  snapshot: Snapshot;
  setSnapshot: Dispatch<SetStateAction<Snapshot>>;
  setPreferences: Dispatch<SetStateAction<Preferences>>;
  preferences: Preferences;
  notify: (message: string, tone?: 'info' | 'success' | 'error') => void;
  revealModule: (module: PanelModule, side: PanelSide) => void;
  loadState: (announce?: boolean) => Promise<void>;
}

/**
 * Owns the work-tab model: tab list, active tab, session opening/closing and
 * split panes. State updates and callback dependency arrays are carried over
 * unchanged from the original in-component implementation.
 */
export function useSessionTabs({
  snapshot, setSnapshot, setPreferences, preferences, notify, revealModule, loadState,
}: SessionTabsOptions) {
  const [tabs, setTabs] = useState<WorkTab[]>([]);
  const [activeTabId, setActiveTabId] = useState('');
  const tabsRef = useRef(tabs);
  const activeTabIdRef = useRef(activeTabId);
  tabsRef.current = tabs;
  activeTabIdRef.current = activeTabId;
  const openingProfiles = useRef(new Set<string>());

  const activeTab = tabs.find((tab) => tab.id === activeTabId);
  const activeSession = snapshot.sessions.find((session) => session.id === activeTab?.activeSessionId);
  const activeProfile = snapshot.profiles.find((profile) => profile.id === activeSession?.profileId);

  const addSessionTab = useCallback((session: Session) => {
    const tab: WorkTab = { id: uid(), sessionIds: [session.id], activeSessionId: session.id, split: 'vertical' };
    setSnapshot((current) => ({
      ...current,
      sessions: [...current.sessions.filter((item) => item.id !== session.id), session],
    }));
    setTabs((current) => [...current, tab]);
    setActiveTabId(tab.id);
    if (session.protocol === 'ftp') {
      setPreferences((current) => ({ ...current, filePanelOpen: true }));
      if (preferences.filePanelDock !== 'bottom') revealModule('files', preferences.filePanelDock);
    }
  }, [preferences.filePanelDock, revealModule, setPreferences, setSnapshot]);

  // forceNew dials a brand-new tab even when a live session for the same
  // profile exists: double-clicking a sidebar entry always opens one more
  // window instead of reusing (and re-focusing) the connected tab.
  const openProfile = useCallback(async (profile: Profile, options?: { forceNew?: boolean }) => {
    const key = options?.forceNew ? `new:${profile.id}:${uid()}` : profile.id;
    if (openingProfiles.current.has(key)) {
      notify('正在连接，请稍候', 'info');
      return;
    }
    const existing = snapshot.sessions.find((session) => session.profileId === profile.id && ['connected', 'connecting'].includes(session.state));
    if (existing && !options?.forceNew) {
      const tab = tabs.find((item) => item.sessionIds.includes(existing.id));
      if (tab) {
        setActiveTabId(tab.id);
        setTabs((current) => current.map((item) => item.id === tab.id ? { ...item, activeSessionId: existing.id } : item));
        return;
      }
    }
    openingProfiles.current.add(key);
    try {
      addSessionTab(await backend.openSession(profile));
    } catch (reason) {
      notify(`连接失败：${errorText(reason)}`, 'error');
    } finally {
      openingProfiles.current.delete(key);
    }
  }, [addSessionTab, notify, snapshot.sessions, tabs]);

  // cloneSession dials an independent session from the source session's
  // original settings (works for unsaved ad-hoc connections too) and shows
  // it as a new tab; the source terminal keeps running untouched.
  const cloneSession = useCallback(async (sessionId: string) => {
    const source = snapshot.sessions.find((item) => item.id === sessionId);
    if (!source) return;
    const key = `clone:${sessionId}:${uid()}`;
    if (openingProfiles.current.has(key)) return;
    openingProfiles.current.add(key);
    try {
      const profile = snapshot.profiles.find((item) => item.id === source.profileId);
      addSessionTab(await backend.cloneSession(sessionId, profile));
    } catch (reason) {
      notify(`克隆终端失败：${errorText(reason)}`, 'error');
    } finally {
      openingProfiles.current.delete(key);
    }
  }, [addSessionTab, notify, snapshot.profiles, snapshot.sessions]);

  // Reconnect re-dials the stopped session under its existing ID: the same
  // tab and terminal scrollback stay in place instead of opening a new tab.
  const reconnectSession = useCallback(async (sessionId: string, size?: { cols: number; rows: number }) => {
    const session = snapshot.sessions.find((item) => item.id === sessionId);
    if (!session) return;
    if (['connected', 'connecting'].includes(session.state)) return;
    const key = `reconnect:${sessionId}`;
    if (openingProfiles.current.has(key)) return;
    openingProfiles.current.add(key);
    setSnapshot((current) => ({
      ...current,
      sessions: current.sessions.map((item) => item.id === sessionId ? { ...item, state: 'connecting', message: '' } : item),
    }));
    const profile = snapshot.profiles.find((item) => item.id === session.profileId);
    try {
      const fresh = await backend.reconnectSession(sessionId, profile, size?.cols, size?.rows);
      setSnapshot((current) => ({
        ...current,
        sessions: current.sessions.map((item) => item.id === sessionId ? { ...item, ...fresh, id: sessionId } : item),
      }));
    } catch (reason) {
      setSnapshot((current) => ({
        ...current,
        sessions: current.sessions.map((item) => item.id === sessionId ? { ...item, state: 'error', message: errorText(reason) } : item),
      }));
      notify(`重连失败：${errorText(reason)}`, 'error');
    } finally {
      openingProfiles.current.delete(key);
    }
  }, [notify, setSnapshot, snapshot.profiles, snapshot.sessions]);

  const connectEdited = async (profile: Profile, save: boolean) => {
    if (openingProfiles.current.has(profile.id)) {
      notify('正在连接，请稍候', 'info');
      return;
    }
    openingProfiles.current.add(profile.id);
    try {
      if (save) {
        await backend.saveProfile(profile);
        if (!preferences.rememberPasswords) await backend.clearCredentials(profile.id);
      }
      addSessionTab(await backend.openAdHoc(profile, false));
      await loadState();
      notify(`正在连接 ${profile.name}`, 'success');
    } finally {
      openingProfiles.current.delete(profile.id);
    }
  };

  const markClosed = useCallback((sessionIds: string[]) => {
    const ids = new Set(sessionIds);
    setSnapshot((current) => ({
      ...current,
      sessions: current.sessions.map((session) => ids.has(session.id) ? { ...session, state: 'closed' } : session),
    }));
  }, [setSnapshot]);

  const closeSession = useCallback((sessionId: string) => {
    void backend.closeSession(sessionId).catch(() => undefined);
    markClosed([sessionId]);
    setTabs((current) => {
      const next = current.map((tab) => {
        if (!tab.sessionIds.includes(sessionId)) return tab;
        const ids = tab.sessionIds.filter((id) => id !== sessionId);
        return { ...tab, sessionIds: ids, activeSessionId: tab.activeSessionId === sessionId ? ids[0] || '' : tab.activeSessionId };
      }).filter((tab) => tab.sessionIds.length > 0);
      if (!next.some((tab) => tab.id === activeTabIdRef.current)) setActiveTabId(next[0]?.id || '');
      return next;
    });
  }, [markClosed]);

  const closeTab = useCallback((id: string) => {
    const tab = tabsRef.current.find((item) => item.id === id);
    if (!tab) return;
    tab.sessionIds.forEach((sessionId) => { void backend.closeSession(sessionId).catch(() => undefined); });
    markClosed(tab.sessionIds);
    setTabs((current) => {
      const index = current.findIndex((item) => item.id === id);
      const next = current.filter((item) => item.id !== id);
      if (id === activeTabIdRef.current) setActiveTabId(next[Math.min(index, next.length - 1)]?.id || '');
      return next;
    });
  }, [markClosed]);

  const closeOthers = useCallback((id: string) => {
    const closing = tabsRef.current.filter((tab) => tab.id !== id).flatMap((tab) => tab.sessionIds);
    closing.forEach((sessionId) => { void backend.closeSession(sessionId).catch(() => undefined); });
    markClosed(closing);
    setTabs((current) => current.filter((tab) => tab.id === id));
    setActiveTabId(id);
  }, [markClosed]);

  const closeAll = useCallback(() => {
    const closing = tabsRef.current.flatMap((tab) => tab.sessionIds);
    closing.forEach((sessionId) => { void backend.closeSession(sessionId).catch(() => undefined); });
    markClosed(closing);
    setTabs([]);
    setActiveTabId('');
  }, [markClosed]);

  const split = useCallback(async (direction: WorkTab['split']) => {
    if (!activeTab || !activeProfile) {
      notify('请先打开一个已保存的连接', 'info');
      return;
    }
    try {
      const session = await backend.openSession(activeProfile);
      setSnapshot((current) => ({ ...current, sessions: [...current.sessions.filter((item) => item.id !== session.id), session] }));
      setTabs((current) => current.map((tab) => tab.id === activeTab.id ? {
        ...tab,
        split: direction,
        sessionIds: [...tab.sessionIds, session.id],
        activeSessionId: session.id,
      } : tab));
    } catch (reason) {
      notify(`无法分屏：${errorText(reason)}`, 'error');
    }
  }, [activeTab, activeProfile, notify, setSnapshot]);

  return {
    tabs, setTabs, activeTabId, setActiveTabId, tabsRef, activeTabIdRef,
    activeTab, activeSession, activeProfile,
    addSessionTab, openProfile, connectEdited, markClosed,
    reconnectSession, cloneSession, closeSession, closeTab, closeOthers, closeAll, split,
  };
}
