import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Activity, Command, LayoutGrid, PanelLeftClose, PanelLeftOpen, Plus, RefreshCw, Rows3, Settings } from 'lucide-react';
import { backend, normalizeGroup, normalizeProfile, onCwd, onPrompt, onSessionState, onTransfer } from './backend';
import type { Group, Preferences, Profile, PromptRequest, Protocol, SavedCommand, Session, Snapshot, Transfer, WorkTab } from './types';
import { defaultPort, uid } from './utils';
import { Sidebar } from './components/Sidebar';
import { Workspace } from './components/Workspace';
import { FilePanel } from './components/FilePanel';
import { ProfileDialog } from './components/ProfileDialog';
import { SettingsDialog } from './components/SettingsDialog';
import { CommandDialog } from './components/CommandDialog';
import { CommandPalette, GroupDialog, ImportDialog, PromptDialog } from './components/MiscDialogs';
import { ConfirmDialog, IconButton, Modal, Toasts, type ToastItem } from './components/UI';
import { ResourcePanel, type ResourceMetrics } from './components/ResourcePanel';
import { FinderFolder } from './components/FinderFolder';
import { ResizeHandle } from './components/ResizeHandle';
import { DEFAULT_HIGH_RISK_RULES, findHighRiskCommand } from './terminalInputGuard';
import { PanelMenu } from './components/PanelMenu';
import { HistoryDialog } from './components/HistoryDialog';
import { TransfersDialog } from './components/TransfersDialog';
import { AppearanceStudio } from './components/AppearanceStudio';
import { apply as applyAppearance, load as loadAppearance } from './appearance';
import { addHistory } from './commandHistory';
import { HamelLogo } from './components/HamelLogo';

const emptySnapshot: Snapshot = { profiles: [], groups: [], sessions: [] };
const defaultPreferences: Preferences = {
  theme: 'midnight',
  fontFamily: 'SFMono-Regular, Menlo, monospace',
  fontSize: 13,
  filePanelDock: 'left',
  filePanelOpen: false,
  sidebarOpen: true,
  showTimestamps: true,
  terminalPalette: 'windterm',
  resourcePanelOpen: true,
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
  paletteVersion: 2,
  sidebarWidth: 280,
  fileWidth: 340,
  resourceWidth: 320,
  fileBottomHeight: 260,
  resourceMetrics: true,
  metricsInterval: 5,
  semanticColors: true,
};

const errorText = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);

function readPreferences(): Preferences {
  try {
    const saved = JSON.parse(localStorage.getItem('hamel.preferences') || '{}') as Partial<Preferences>;
    const merged = {
      ...defaultPreferences,
      ...saved,
      sidebarOpen: saved.sidebarOpen ?? window.innerWidth > 860,
    };
    if (saved.paletteVersion !== 2) { merged.terminalPalette = 'windterm'; merged.paletteVersion = 2; }
    merged.resourceWidth = Math.max(300, merged.resourceWidth || 320);
    return merged;
  } catch {
    return { ...defaultPreferences, sidebarOpen: window.innerWidth > 860 };
  }
}

function readCommands(): SavedCommand[] {
  try {
    const value = JSON.parse(localStorage.getItem('hamel.commands') || '[]');
    return Array.isArray(value) ? value.filter((item) => item && item.id && item.command) : [];
  } catch {
    return [];
  }
}

function sortedSnapshot(snapshot: Snapshot): Snapshot {
  return {
    profiles: [...snapshot.profiles].sort((a, b) => (a.order || 0) - (b.order || 0) || a.name.localeCompare(b.name, 'zh-CN')),
    groups: [...snapshot.groups].sort((a, b) => a.order - b.order || a.name.localeCompare(b.name, 'zh-CN')),
    sessions: snapshot.sessions,
  };
}

type ProfileEditor = { profile?: Profile; protocol?: Protocol; groupId?: string };
type GroupEditor = { group?: Group; parentId?: string };
type DeleteRequest = { kind: 'profile' | 'group'; id: string; name: string };
type OSDetectionState = { groupId: string; groupName: string; current: string; done: number; failed: number; total: number; cancelling: boolean };

export default function App() {
  const [snapshot, setSnapshot] = useState<Snapshot>(emptySnapshot);
  const [tabs, setTabs] = useState<WorkTab[]>([]);
  const [activeTabId, setActiveTabId] = useState('');
  const [preferences, setPreferences] = useState<Preferences>(readPreferences);
  const [savedCommands, setSavedCommands] = useState<SavedCommand[]>(readCommands);
  const [transfers, setTransfers] = useState<Transfer[]>([]);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [profileEditor, setProfileEditor] = useState<ProfileEditor>();
  const [groupEditor, setGroupEditor] = useState<GroupEditor>();
  const [deleteRequest, setDeleteRequest] = useState<DeleteRequest>();
  const [showSettings, setShowSettings] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [showCommand, setShowCommand] = useState(false);
  const [showPalette, setShowPalette] = useState(false);
  const [leftPanel, setLeftPanel] = useState<'sessions' | 'files'>('sessions');
  const [showPanelMenu, setShowPanelMenu] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [showTransfers, setShowTransfers] = useState(false);
  const [osDetection, setOSDetection] = useState<OSDetectionState>();
  const osDetectionCancel = useRef(false);
  const [showAppearance, setShowAppearance] = useState(false);
  const [resourceMetrics, setResourceMetrics] = useState<ResourceMetrics>();
  const [metricsReload, setMetricsReload] = useState(0);
  const [resizing, setResizing] = useState(false);
  const [promptQueue, setPromptQueue] = useState<PromptRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const tabsRef = useRef(tabs);
  const activeTabIdRef = useRef(activeTabId);
  tabsRef.current = tabs;
  activeTabIdRef.current = activeTabId;

  const notify = useCallback((message: string, tone: ToastItem['tone'] = 'info') => {
    const id = uid();
    setToasts((items) => [...items.slice(-3), { id, message, tone }]);
    window.setTimeout(() => setToasts((items) => items.filter((item) => item.id !== id)), 4200);
  }, []);

  const loadState = useCallback(async (announce = false) => {
    setRefreshing(true);
    try {
      const next = sortedSnapshot(await backend.listState());
      setSnapshot(next);
      if (announce) notify('连接库已刷新', 'success');
    } catch (reason) {
      notify(`无法读取配置：${errorText(reason)}`, 'error');
      if (announce) throw reason;
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [notify]);

  useEffect(() => { void loadState(); }, [loadState]);
  useEffect(() => { applyAppearance(loadAppearance()); }, []);

  useEffect(() => onSessionState((incoming) => {
    if (!incoming.id) return;
    setSnapshot((current) => {
      const existing = current.sessions.find((item) => item.id === incoming.id);
      if (!existing) return { ...current, sessions: [...current.sessions, incoming] };
      const merged: Session = {
        ...existing,
        state: incoming.state || existing.state,
        message: incoming.message || (incoming.state === 'connected' ? '' : existing.message),
        exitCode: incoming.exitCode ?? existing.exitCode,
      };
      return { ...current, sessions: current.sessions.map((item) => item.id === incoming.id ? merged : item) };
    });
  }), []);

  useEffect(() => onTransfer((incoming) => {
    if (!incoming.id) return;
    setTransfers((current) => {
      const previous = current.find((item) => item.id === incoming.id);
      return [...current.filter((item) => item.id !== incoming.id), { ...previous, ...incoming }].slice(-40);
    });
  }), []);

  useEffect(() => onPrompt((incoming) => {
    if (!incoming.id) return;
    setPromptQueue((current) => [...current.filter((item) => item.id !== incoming.id), incoming]);
  }), []);

  useEffect(() => onCwd((id, cwd) => {
    setSnapshot((current) => ({ ...current, sessions: current.sessions.map((session) => session.id === id ? { ...session, cwd } : session) }));
  }), []);

  useEffect(() => {
    try { localStorage.setItem('hamel.preferences', JSON.stringify(preferences)); } catch { /* Storage can be unavailable in previews. */ }
    document.documentElement.dataset.theme = preferences.theme;
    document.documentElement.style.colorScheme = preferences.theme === 'daylight' ? 'light' : 'dark';
  }, [preferences]);

  useEffect(() => {
    try { localStorage.setItem('hamel.commands', JSON.stringify(savedCommands)); } catch { /* Keep commands in memory. */ }
  }, [savedCommands]);

  const activeTab = tabs.find((tab) => tab.id === activeTabId);
  const activeSession = snapshot.sessions.find((session) => session.id === activeTab?.activeSessionId);
  const activeProfile = snapshot.profiles.find((profile) => profile.id === activeSession?.profileId);
  const activeStatusText = !activeSession ? '未连接' : ({ connected: '终端就绪', connecting: '正在连接', disconnected: '已断开', error: '连接异常', closed: '已关闭' } as const)[activeSession.state];
  const sendActiveCommand = useCallback(async (command: string): Promise<boolean> => {
    if (!activeSession) { notify('请先打开一个终端会话', 'info'); return false; }
    if (preferences.commandGuard && findHighRiskCommand(command, preferences.commandRules)) { notify('高风险命令已拦截', 'error'); return false; }
    try {
      await backend.write(activeSession.id, `${command}\r`);
      addHistory(command, activeSession.name);
      return true;
    } catch (reason) {
      notify(`命令发送失败：${errorText(reason)}`, 'error');
      return false;
    }
  }, [activeSession, preferences.commandGuard, preferences.commandRules, notify]);

  const detectGroupOperatingSystems = useCallback(async (group: Group) => {
    if (osDetection) return;
    const groupIds = new Set([group.id]);
    let changed = true;
    while (changed) {
      changed = false;
      snapshot.groups.forEach((item) => {
        if (item.parentId && groupIds.has(item.parentId) && !groupIds.has(item.id)) { groupIds.add(item.id); changed = true; }
      });
    }
    const targets = snapshot.profiles.filter((profile) => profile.groupId && groupIds.has(profile.groupId));
    if (!targets.length) { notify('此分组没有可检测的连接', 'info'); return; }
    osDetectionCancel.current = false;
    let done = 0;
    let failed = 0;
    setOSDetection({ groupId: group.id, groupName: group.name, current: '准备检测', done, failed, total: targets.length, cancelling: false });
    for (const profile of targets) {
      if (osDetectionCancel.current) break;
      setOSDetection((current) => current ? { ...current, current: profile.name } : current);
      try { await backend.detectProfileOperatingSystem(profile); done += 1; }
      catch { failed += 1; }
      setOSDetection((current) => current ? { ...current, done, failed } : current);
    }
    await loadState();
    const cancelled = osDetectionCancel.current;
    setOSDetection(undefined);
    osDetectionCancel.current = false;
    notify(`检测${cancelled ? '已取消' : '完成'}：成功 ${done} 台，失败 ${failed} 台，未检测 ${targets.length - done - failed} 台`, failed ? 'info' : 'success');
  }, [osDetection, snapshot.groups, snapshot.profiles, loadState, notify]);
  useEffect(() => {
    setResourceMetrics(undefined);
    if (!preferences.resourceMetrics || !activeSession || activeSession.state !== 'connected') return;
    let stopped = false;
    const sample = () => {
      void backend.getSessionMetrics(activeSession.id).then((value) => { if (!stopped) setResourceMetrics(value); }).catch(() => undefined);
    };
    sample();
    const timer = window.setInterval(sample, preferences.metricsInterval * 1000);
    return () => { stopped = true; window.clearInterval(timer); };
  }, [activeSession?.id, activeSession?.state, preferences.resourceMetrics, preferences.metricsInterval, metricsReload]);
  const prompt = promptQueue[0];
  const openingProfiles = useRef(new Set<string>());

  const addSessionTab = useCallback((session: Session) => {
    const tab: WorkTab = { id: uid(), sessionIds: [session.id], activeSessionId: session.id, split: 'vertical' };
    setSnapshot((current) => ({
      ...current,
      sessions: [...current.sessions.filter((item) => item.id !== session.id), session],
    }));
    setTabs((current) => [...current, tab]);
    setActiveTabId(tab.id);
    if (session.protocol === 'ftp') { setPreferences((current) => ({ ...current, filePanelOpen: true })); setLeftPanel('files'); }
  }, []);

  const openProfile = useCallback(async (profile: Profile) => {
    if (openingProfiles.current.has(profile.id)) return;
    const existing = snapshot.sessions.find((session) => session.profileId === profile.id && ['connected', 'connecting'].includes(session.state));
    if (existing) {
      const tab = tabs.find((item) => item.sessionIds.includes(existing.id));
      if (tab) {
        setActiveTabId(tab.id);
        setTabs((current) => current.map((item) => item.id === tab.id ? { ...item, activeSessionId: existing.id } : item));
        return;
      }
    }
    openingProfiles.current.add(profile.id);
    try {
      addSessionTab(await backend.openSession(profile));
    } catch (reason) {
      notify(`连接失败：${errorText(reason)}`, 'error');
    } finally {
      openingProfiles.current.delete(profile.id);
    }
  }, [addSessionTab, notify, snapshot.sessions, tabs]);

  const saveProfile = useCallback(async (profile: Profile) => {
    await backend.saveProfile(profile);
    if (!preferences.rememberPasswords) await backend.clearCredentials(profile.id);
    await loadState();
    notify('连接配置已保存', 'success');
  }, [loadState, notify, preferences.rememberPasswords]);

  const connectEdited = async (profile: Profile, save: boolean) => {
    if (openingProfiles.current.has(profile.id)) return;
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
  }, []);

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
  }, [activeTab, activeProfile, notify]);

  const toggleRecording = useCallback(async () => {
    if (!activeSession) return;
    const enabled = !activeSession.recording;
    try {
      await backend.setRecording(activeSession.id, enabled);
      setSnapshot((current) => ({
        ...current,
        sessions: current.sessions.map((item) => item.id === activeSession.id ? { ...item, recording: enabled } : item),
      }));
      notify(enabled ? '会话录制已开始' : '会话录制已停止', 'success');
    } catch (reason) {
      notify(`录制操作失败：${errorText(reason)}`, 'error');
    }
  }, [activeSession, notify]);

  const fullscreen = useCallback(() => {
    const operation = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.();
    if (operation) void operation.catch((reason) => notify(`无法切换全屏：${errorText(reason)}`, 'error'));
  }, [notify]);

  const toggleFilePanel = () => {
    const opening = !preferences.filePanelOpen;
    setPreferences((value) => ({ ...value, filePanelOpen: opening }));
    if (opening && preferences.filePanelDock === 'left') setLeftPanel('files');
    if (!opening) setLeftPanel('sessions');
  };

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key === 'F11') { event.preventDefault(); fullscreen(); return; }
      if (event.key === 'Tab' && event.ctrlKey) {
        event.preventDefault();
        const index = tabs.findIndex((tab) => tab.id === activeTabId);
        if (tabs.length) {
          const offset = event.shiftKey ? -1 : 1;
          setActiveTabId(tabs[(index + offset + tabs.length) % tabs.length].id);
        }
        return;
      }
      if (!(event.metaKey || event.ctrlKey)) return;
      if (document.querySelector('.modal-backdrop, .palette-backdrop')) return;
      const key = event.key.toLowerCase();
      if (key === 'k') { event.preventDefault(); setShowPalette(true); }
      else if (key === 'n') { event.preventDefault(); setProfileEditor({}); }
      else if (key === 'b') { event.preventDefault(); setPreferences((value) => ({ ...value, sidebarOpen: !value.sidebarOpen })); }
      else if (key === 'j' && activeSession) { event.preventDefault(); toggleFilePanel(); }
      else if (key === 'w' && activeTabId) { event.preventDefault(); closeTab(activeTabId); }
      else if (key === 'f' && activeSession) { event.preventDefault(); document.querySelector<HTMLButtonElement>('[aria-label^="在终端中查找"]')?.click(); }
      else if (key === 'r' && activeSession) { event.preventDefault(); void toggleRecording(); }
      else if (key === 'enter') { event.preventDefault(); setShowCommand(true); }
      else if (event.key === '\\') { event.preventDefault(); void split(event.shiftKey ? 'horizontal' : 'vertical'); }
      else if (event.key === ',') { event.preventDefault(); setShowSettings(true); }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [activeSession, activeTabId, closeTab, fullscreen, split, tabs, toggleRecording, preferences.filePanelDock, preferences.filePanelOpen]);

  const moveProfile = async (id: string, groupId: string) => {
    const profile = snapshot.profiles.find((item) => item.id === id);
    if (!profile || (profile.groupId || '') === groupId) return;
    try {
      await backend.saveProfile({ ...profile, groupId });
      await loadState();
      notify(groupId ? '连接已移动到分组' : '连接已移出分组', 'success');
    } catch (reason) { notify(`移动失败：${errorText(reason)}`, 'error'); }
  };

  const moveGroup = async (sourceId: string, targetId: string) => {
    const source = snapshot.groups.find((item) => item.id === sourceId);
    const target = snapshot.groups.find((item) => item.id === targetId);
    if (!source || !target || (source.parentId || '') !== (target.parentId || '')) {
      notify('拖动分组可在同级之间排序', 'info');
      return;
    }
    const siblings = snapshot.groups
      .filter((item) => (item.parentId || '') === (source.parentId || ''))
      .sort((a, b) => a.order - b.order);
    const ordered = siblings.filter((item) => item.id !== sourceId);
    const targetIndex = ordered.findIndex((item) => item.id === targetId);
    if (targetIndex < 0) return;
    ordered.splice(targetIndex, 0, source);
    try {
      await backend.setGroupOrder(ordered.map((item) => item.id));
      await loadState();
    } catch (reason) { notify(`分组排序失败：${errorText(reason)}`, 'error'); }
  };

  const deleteConfirmed = async () => {
    if (!deleteRequest) return;
    try {
      if (deleteRequest.kind === 'profile') await backend.deleteProfile(deleteRequest.id);
      else await backend.deleteGroup(deleteRequest.id);
      setDeleteRequest(undefined);
      await loadState();
      notify(deleteRequest.kind === 'profile' ? '连接已删除' : '分组已删除', 'success');
    } catch (reason) { notify(`删除失败：${errorText(reason)}`, 'error'); }
  };

  const exportData = async () => {
    try {
      const name = `HAMEL-${new Date().toISOString().slice(0, 10)}.hamel`;
      const picked = preferences.exportAskPath ? await backend.pickSavePath(name) : '';
      if (preferences.exportAskPath && !picked) return;
      const saved = await backend.exportDataTo(picked);
      notify(`配置已导出到 ${saved}（不含密码）`, 'success');
    } catch (reason) { notify(`导出失败：${errorText(reason)}`, 'error'); }
  };

  const importSSH = async (data: string) => {
    const profiles: Profile[] = [];
    let current: Profile[] = [];
    for (const line of data.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const match = trimmed.match(/^(\S+)\s+(.+)$/);
      if (!match) continue;
      const [, rawKey, rawValue] = match;
      const key = rawKey.toLowerCase();
      const value = rawValue.replace(/^['"]|['"]$/g, '');
      if (key === 'host') {
        current = value.split(/\s+/).filter((name) => name && !/[?!*]/.test(name)).map((name) => normalizeProfile({
          id: uid(), name, host: name, protocol: 'ssh', port: 22, auth: 'password',
        }));
        profiles.push(...current);
      } else if (key === 'hostname') current.forEach((profile) => { profile.host = value; });
      else if (key === 'user') current.forEach((profile) => { profile.username = value; });
      else if (key === 'port') current.forEach((profile) => { profile.port = Number(value) || 22; });
      else if (key === 'identityfile') current.forEach((profile) => { profile.auth = 'key'; profile.privateKeyPath = value; });
    }
    if (!profiles.length) throw new Error('SSH 配置中没有可导入的 Host');
    for (const profile of profiles) await backend.saveProfile(profile);
    await loadState();
    notify(`已导入 ${profiles.length} 个 SSH 连接`, 'success');
  };

  const importLegacy = async (data: string) => {
    const parsed = JSON.parse(data);
    const values = Array.isArray(parsed) ? parsed : parsed.profiles;
    if (!Array.isArray(values)) throw new Error('没有找到连接配置');
    const rawGroups = !Array.isArray(parsed) && Array.isArray(parsed.groups) ? parsed.groups : [];
    const groupIds = new Map<string, string>();
    const groups = rawGroups.map((value: unknown) => {
      const group = normalizeGroup(value);
      const id = uid();
      if (group.id) groupIds.set(group.id, id);
      return { ...group, id };
    });
    for (const group of groups) {
      await backend.saveGroup({ ...group, parentId: group.parentId ? groupIds.get(group.parentId) || '' : '' });
    }
    for (const value of values) {
      const profile = normalizeProfile(value);
      await backend.saveProfile({
        ...profile,
        id: uid(),
        port: Number(profile.port || defaultPort(profile.protocol)),
        groupId: profile.groupId ? groupIds.get(profile.groupId) || '' : '',
      });
    }
    await loadState();
    notify(`已导入 ${values.length} 个连接${groups.length ? `、${groups.length} 个分组` : ''}`, 'success');
  };

  const importData = async (data: string, format: string) => {
    const trimmed = data.trim();
    if (!trimmed) throw new Error('导入内容为空');
    const detected = format === 'auto'
      ? /^\s*Host\s+\S+/im.test(trimmed) ? 'ssh' : trimmed.startsWith('[') ? 'legacy' : 'hamel'
      : format;
    if (detected === 'ssh') { await importSSH(trimmed); return; }
    if (detected === 'legacy') { await importLegacy(trimmed); return; }
    await backend.importData(trimmed);
    await loadState();
    notify('HAMEL 配置导入完成', 'success');
  };

  const cycleTheme = () => {
    const themes: Preferences['theme'][] = ['midnight', 'graphite', 'daylight'];
    setPreferences((value) => ({ ...value, theme: themes[(themes.indexOf(value.theme) + 1) % themes.length] }));
  };

  const tabActions = useMemo(() => ({ onCloseTab: closeTab, onCloseOthers: closeOthers, onCloseAll: closeAll }), [closeAll, closeOthers, closeTab]);
  const shellClass = [
    'app-shell',
    preferences.sidebarOpen ? '' : 'sidebar-collapsed',
    `dock-${preferences.filePanelDock}`,
    preferences.filePanelOpen && activeSession ? 'files-open' : '',
    preferences.highContrastFiles ? 'files-high-contrast' : '',
    resizing ? 'is-resizing' : '',
  ].filter(Boolean).join(' ');

  const sidebarContent = <Sidebar
    profiles={snapshot.profiles}
    groups={snapshot.groups}
    sessions={snapshot.sessions}
    activeProfileId={activeProfile?.id}
    onOpen={(profile) => void openProfile(profile)}
    onNew={(protocol, groupId) => setProfileEditor({ protocol, groupId })}
    onEdit={(profile) => setProfileEditor({ profile })}
    onDuplicate={(profile) => {
      void backend.duplicateProfile(profile.id)
        .then(() => loadState())
        .then(() => notify('已创建连接副本', 'success'))
        .catch((reason) => notify(`复制失败：${errorText(reason)}`, 'error'));
    }}
    onDelete={(profile) => setDeleteRequest({ kind: 'profile', id: profile.id, name: profile.name })}
    onMoveProfile={(id, groupId) => void moveProfile(id, groupId)}
    onGroupNew={(parentId) => setGroupEditor({ parentId })}
    onGroupEdit={(group) => setGroupEditor({ group })}
    onGroupDelete={(group) => setDeleteRequest({ kind: 'group', id: group.id, name: group.name })}
    onGroupMove={(source, target) => void moveGroup(source, target)}
    collapseGroups={preferences.collapseGroups}
    systemIcons={preferences.systemIcons}
    onDetectGroupOS={(group) => void detectGroupOperatingSystems(group)}
    detectingGroup={Boolean(osDetection)}
  />;
  const fileContent = activeSession ? <FilePanel
    session={activeSession}
    transfers={transfers}
    dock={preferences.filePanelDock}
    followCwd={preferences.followCwd}
    onToggleFollowCwd={() => setPreferences((value) => ({ ...value, followCwd: !value.followCwd }))}
    onClose={() => { setPreferences((value) => ({ ...value, filePanelOpen: false })); setLeftPanel('sessions'); }}
    notify={notify}
  /> : null;
  const combinedLeft = preferences.filePanelDock === 'left' && preferences.filePanelOpen && activeSession;
  const leftWidth = combinedLeft ? preferences.fileWidth : preferences.sidebarWidth;

  return <div className={shellClass}>
    <header className="brand-bar">
      <div className="brand-center">
        <span className={`sync-indicator ${refreshing ? 'busy' : ''}`}><i />{loading ? '正在读取本地配置' : `${snapshot.profiles.length} 个连接 · 本地就绪`}</span>
      </div>
      <div className="brand-actions">
        <button className="quick-action-button" onClick={() => setShowPanelMenu(true)}><LayoutGrid size={14} /><span>窗格</span></button>
        <button className="quick-action-button" onClick={() => setShowPalette(true)}><Command size={14} /><span>快捷操作</span><kbd>⌘ K</kbd></button>
        <IconButton label="刷新连接库" onClick={() => { void loadState(true).catch(() => undefined); }} disabled={refreshing}><RefreshCw size={16} className={refreshing ? 'spin' : ''} /></IconButton>
        <IconButton label={preferences.sidebarOpen ? '收起连接库' : '展开连接库'} onClick={() => setPreferences((value) => ({ ...value, sidebarOpen: !value.sidebarOpen }))}>{preferences.sidebarOpen ? <PanelLeftClose size={17} /> : <PanelLeftOpen size={17} />}</IconButton>
        <IconButton label="新建连接" onClick={() => setProfileEditor({})}><Plus size={18} /></IconButton>
        <IconButton label="资源管理器" className={preferences.resourcePanelOpen ? 'selected' : ''} onClick={() => setPreferences((value) => ({ ...value, resourcePanelOpen: !value.resourcePanelOpen }))}><Activity size={17} /></IconButton>
        <IconButton label="偏好设置" onClick={() => setShowSettings(true)}><Settings size={17} /></IconButton>
      </div>
    </header>

    <div className="app-body">
      {preferences.sidebarOpen && <>
        <button className="sidebar-scrim" aria-label="关闭连接库" onClick={() => setPreferences((value) => ({ ...value, sidebarOpen: false }))} />
        <div className="sidebar-shell" style={{ width: leftWidth }}>
          {combinedLeft ? <div className="left-console">
            <div className="left-panel-tabs" role="tablist" aria-label="连接与文件">
              <button role="tab" aria-selected={leftPanel === 'sessions'} className={leftPanel === 'sessions' ? 'active' : ''} onClick={() => setLeftPanel('sessions')}><Rows3 size={15} />会话</button>
              <button role="tab" aria-selected={leftPanel === 'files'} className={leftPanel === 'files' ? 'active' : ''} onClick={() => setLeftPanel('files')}><FinderFolder size={16} />文件管理器</button>
            </div>
            <div className="left-panel-content">{leftPanel === 'sessions' ? sidebarContent : fileContent}</div>
          </div> : sidebarContent}
          <ResizeHandle onDragging={setResizing} axis="x" value={leftWidth} min={220} max={520} label="调整左侧面板宽度" onChange={(width) => setPreferences((value) => combinedLeft ? { ...value, fileWidth: width } : { ...value, sidebarWidth: width })} />
        </div>
      </>}

      <div className="work-area">
        <Workspace
          tabs={tabs}
          activeTabId={activeTabId}
          sessions={snapshot.sessions}
          profiles={snapshot.profiles}
          preferences={preferences}
          onTab={setActiveTabId}
          {...tabActions}
          onNew={() => setProfileEditor({})}
          onOpen={(profile) => void openProfile(profile)}
          onNewProtocol={(protocol) => setProfileEditor({ protocol })}
          onSplit={(direction) => void split(direction)}
          onActiveSession={(tabId, sessionId) => {
            setActiveTabId(tabId);
            setTabs((current) => current.map((tab) => tab.id === tabId ? { ...tab, activeSessionId: sessionId } : tab));
          }}
          onCloseSession={closeSession}
          onCommand={() => setShowCommand(true)}
          onToggleFiles={toggleFilePanel}
          savedCommands={savedCommands}
          onSavedChange={setSavedCommands}
          onSendCommand={sendActiveCommand}
          onPreferencesChange={setPreferences}
        />
        {preferences.filePanelOpen && activeSession && preferences.filePanelDock !== 'left' && <div className={`file-shell dock-${preferences.filePanelDock}`} style={preferences.filePanelDock === 'bottom' ? { height: preferences.fileBottomHeight } : { width: preferences.fileWidth }}>
          {fileContent}
          <ResizeHandle onDragging={setResizing} reverse axis={preferences.filePanelDock === 'bottom' ? 'y' : 'x'} value={preferences.filePanelDock === 'bottom' ? preferences.fileBottomHeight : preferences.fileWidth} min={180} max={560} label="调整文件面板" onChange={(size) => setPreferences((value) => preferences.filePanelDock === 'bottom' ? { ...value, fileBottomHeight: size } : { ...value, fileWidth: size })} />
        </div>}
        {preferences.resourcePanelOpen && <div className="resource-shell" style={{ width: preferences.resourceWidth }}>
                  <ResourcePanel
          sessions={snapshot.sessions.filter((session) => session.state !== 'closed')}
          activeId={activeSession?.id}
          onFocus={(id) => {
            const tab = tabs.find((item) => item.sessionIds.includes(id));
            if (!tab) return;
            setActiveTabId(tab.id);
            setTabs((current) => current.map((item) => item.id === tab.id ? { ...item, activeSessionId: id } : item));
          }}
          onCloseSession={closeSession}
          metrics={resourceMetrics}
          showHistory={preferences.historyPanelEnabled}
          onSendCommand={sendActiveCommand}
          onRefreshMetrics={() => setMetricsReload((value) => value + 1)}
          onTerminateProcess={(pid) => {
            if (!activeSession) return;
            void backend.terminateProcess(activeSession.id, pid)
              .then(() => { notify(`已向进程 ${pid} 发送终止信号`, 'success'); setMetricsReload((value) => value + 1); })
              .catch((reason) => notify(`进程操作失败：${errorText(reason)}`, 'error'));
          }}
          onClose={() => setPreferences((value) => ({ ...value, resourcePanelOpen: false }))}
        />
          <ResizeHandle onDragging={setResizing} reverse axis="x" value={preferences.resourceWidth} min={300} max={520} label="调整资源管理器宽度" onChange={(width) => setPreferences((value) => ({ ...value, resourceWidth: width }))} />
        </div>}
      </div>
    </div>
    <footer className="workspace-status app-status-bar"><div><span className="status-brand-mark"><HamelLogo size={22} /></span><span className={`status-pill ${activeSession?.state || 'closed'}`}><i />{activeSession?.state || 'offline'}</span>{activeSession && <><span>{activeSession.protocol.toUpperCase()}</span><span>UTF-8</span></>}</div><div>{activeSession?.recording && <button className="status-recording" onClick={() => void toggleRecording()}><i />正在录制 · 点击停止</button>}<span>{activeStatusText}</span></div></footer>

    {profileEditor && <ProfileDialog
      profile={profileEditor.profile}
      protocol={profileEditor.protocol}
      groupId={profileEditor.groupId}
      groups={snapshot.groups}
      profiles={snapshot.profiles}
      onClose={() => setProfileEditor(undefined)}
      onSave={saveProfile}
      onConnect={connectEdited}
      defaults={preferences}
    />}
    {groupEditor && <GroupDialog
      group={groupEditor.group}
      parentId={groupEditor.parentId}
      onClose={() => setGroupEditor(undefined)}
      onSave={async (name) => {
        try {
          const siblings = snapshot.groups.filter((group) => (group.parentId || '') === (groupEditor.parentId || ''));
          const order = Math.max(-1, ...siblings.map((group) => group.order)) + 1;
          await backend.saveGroup(groupEditor.group
            ? { ...groupEditor.group, name }
            : { id: uid(), name, parentId: groupEditor.parentId, order });
          await loadState();
          notify(groupEditor.group ? '分组已重命名' : '分组已创建', 'success');
        } catch (reason) { notify(`保存分组失败：${errorText(reason)}`, 'error'); }
      }}
    />}
    {deleteRequest && <ConfirmDialog
      title={`删除${deleteRequest.kind === 'profile' ? '连接' : '分组'}“${deleteRequest.name}”？`}
      message={deleteRequest.kind === 'profile' ? '连接配置将被删除，已打开的终端不受影响。' : '分组及其组织关系将被移除，请确认不再需要。'}
      onClose={() => setDeleteRequest(undefined)}
      onConfirm={() => void deleteConfirmed()}
    />}
    {showSettings && <SettingsDialog preferences={preferences} onChange={setPreferences} onClose={() => setShowSettings(false)} onImport={() => { setShowSettings(false); setShowImport(true); }} onExport={() => { setShowSettings(false); void exportData(); }} onCustomize={() => { setShowSettings(false); setShowAppearance(true); }} />}
    {showAppearance && <AppearanceStudio preferences={preferences} onChange={setPreferences} onClose={() => setShowAppearance(false)} />}
    {showImport && <ImportDialog onImport={importData} onClose={() => setShowImport(false)} />}
    {showCommand && <CommandDialog
      sessions={snapshot.sessions}
      activeSessionId={activeSession?.id}
      saved={savedCommands}
      onSavedChange={setSavedCommands}
      onClose={() => setShowCommand(false)}
      onSend={async (command, ids) => {
        if (preferences.commandGuard && findHighRiskCommand(command, preferences.commandRules)) {
          notify('高风险命令已拦截，未发送到任何会话', 'error');
          return;
        }
        await Promise.all(ids.map((id) => backend.write(id, `${command}\r`)));
        addHistory(command, activeSession?.name || '批量发送');
        notify(`命令已发送到 ${ids.length} 个会话`, 'success');
      }}
    />}
    {showPalette && <CommandPalette
      profiles={snapshot.profiles}
      onOpen={(profile) => void openProfile(profile)}
      onNew={() => setProfileEditor({})}
      onSettings={() => setShowSettings(true)}
      onCommand={() => setShowCommand(true)}
      onTheme={cycleTheme}
      onImport={() => setShowImport(true)}
      onClose={() => setShowPalette(false)}
    />}
    {prompt && <PromptDialog prompt={prompt} onAnswer={async (id, answer) => {
      try {
        await backend.answerPrompt(id, answer);
        setPromptQueue((current) => current.filter((item) => item.id !== id));
      } catch (reason) { notify(`回应失败：${errorText(reason)}`, 'error'); }
    }} />}
    {showPanelMenu && <PanelMenu
      resourceOpen={preferences.resourcePanelOpen} fileOpen={preferences.filePanelOpen} sidebarOpen={preferences.sidebarOpen}
      onToggleResource={() => setPreferences((value) => ({ ...value, resourcePanelOpen: !value.resourcePanelOpen }))}
      onToggleFile={() => { if (activeSession) toggleFilePanel(); else notify('请先打开一个终端会话', 'info'); }}
      onToggleSessions={() => setPreferences((value) => ({ ...value, sidebarOpen: !value.sidebarOpen }))}
      onHistory={() => setShowHistory(true)} onSender={() => setShowCommand(true)}
      onShell={() => setProfileEditor({ protocol: 'local' })} onTransfers={() => setShowTransfers(true)}
      onClose={() => setShowPanelMenu(false)}
    />}
    {showHistory && <HistoryDialog onClose={() => setShowHistory(false)} onSend={(command) => { void sendActiveCommand(command); }} />}
    {showTransfers && <TransfersDialog transfers={transfers} onCancel={(id) => void backend.cancelTransfer(id)} onClose={() => setShowTransfers(false)} />}
    {osDetection && <Modal title="检测所有操作系统" subtitle={`${osDetection.groupName} · 逐台检测，每台最多 8 秒`} onClose={() => { osDetectionCancel.current = true; setOSDetection((current) => current ? { ...current, cancelling: true } : current); }} footer={<button className="button secondary" disabled={osDetection.cancelling} onClick={() => { osDetectionCancel.current = true; setOSDetection((current) => current ? { ...current, cancelling: true } : current); }}>取消检测</button>}><div aria-live="polite"><p>正在检测：{osDetection.current}</p><p>成功 {osDetection.done} 台 · 失败 {osDetection.failed} 台 · 共 {osDetection.total} 台</p>{osDetection.cancelling && <p>正在取消，当前连接结束后停止…</p>}</div></Modal>}
    <Toasts items={toasts} dismiss={(id) => setToasts((items) => items.filter((item) => item.id !== id))} />
  </div>;
}
