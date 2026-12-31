import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Activity, History, Rows3 } from 'lucide-react';
import { backend } from './backend';
import type { Preferences, Profile, PromptRequest, SavedCommand, Snapshot, Transfer } from './types';
import { uid } from './utils';
import { errorText, readCommands, sortedSnapshot } from './appHelpers';
import { importData as runImportData } from './imports';
import { dockModules, readPreferences, type PanelModule, type PanelSide } from './preferences';
import type { DeleteRequest, GroupEditor, ProfileEditor } from './appTypes';
import { useBackendEvents } from './hooks/useBackendEvents';
import { useDirectoryIndex } from './hooks/useDirectoryIndex';
import { useSessionTabs } from './hooks/useSessionTabs';
import { useShortcuts } from './hooks/useShortcuts';
import { useOsDetection } from './hooks/useOsDetection';
import { Sidebar } from './components/Sidebar';
import { Workspace } from './components/Workspace';
import { FilePanel } from './components/FilePanel';
import { Toasts, type ToastItem } from './components/UI';
import { ResourcePanel, type ResourceMetrics } from './components/ResourcePanel';
import { FinderFolder } from './components/FinderFolder';
import { ResizeHandle } from './components/ResizeHandle';
import { findHighRiskCommand } from './terminalInputGuard';
import { PanelDock, type DockModule } from './components/PanelDock';
import { VersionBadge } from './components/VersionBadge';
import { AppDialogs } from './components/AppDialogs';
import { apply as applyAppearance, load as loadAppearance, subscribe as subscribeAppearance } from './appearance';
import { addHistory } from './commandHistory';
import { addLocalDataToExport } from './dataExchange';
import { LucasTermLogo } from './components/LucasTermLogo';
import { writeStored } from './storage';
import { createLatestLoadState, runLatestLoad, startResourceSampler } from './appRuntime';
import { mergeSiblingGroupOrder } from './groupOrder';
import { WindowFullscreen, WindowIsFullscreen, WindowUnfullscreen } from '../wailsjs/runtime/runtime';

const emptySnapshot: Snapshot = { profiles: [], groups: [], sessions: [] };

export default function App() {
  const [snapshot, setSnapshot] = useState<Snapshot>(emptySnapshot);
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
  const [leftPanel, setLeftPanel] = useState<PanelModule>('sessions');
  const [rightPanel, setRightPanel] = useState<PanelModule>('resources');
  const [panelMenuSide, setPanelMenuSide] = useState<PanelSide | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [showTransfers, setShowTransfers] = useState(false);
  const [showAppearance, setShowAppearance] = useState(false);
  const [resourceMetrics, setResourceMetrics] = useState<ResourceMetrics>();
  const [metricsReload, setMetricsReload] = useState(0);
  const [resizing, setResizing] = useState(false);
  const [promptQueue, setPromptQueue] = useState<PromptRequest[]>([]);
  const [, setLoading] = useState(true);
  const loadStateControl = useRef(createLatestLoadState());
  const revealModule = useCallback((module: PanelModule, side: PanelSide) => {
    if (side === 'left') setLeftPanel(module); else setRightPanel(module);
  }, []);
  const [, setRefreshing] = useState(false);

  const notify = useCallback((message: string, tone: ToastItem['tone'] = 'info') => {
    const id = uid();
    setToasts((items) => [...items.slice(-3), { id, message, tone }]);
    window.setTimeout(() => setToasts((items) => items.filter((item) => item.id !== id)), 4200);
  }, []);

  const loadState = useCallback((announce = false) => runLatestLoad(
    loadStateControl.current,
    async () => sortedSnapshot(await backend.listState()),
    {
      onPending: (pending) => setRefreshing(pending > 0),
      onValue: (next) => {
        setSnapshot(next);
        if (announce) notify('连接库已刷新', 'success');
      },
      onError: (reason) => {
        notify(`无法读取配置：${errorText(reason)}`, 'error');
        if (announce) throw reason;
      },
      onSettled: () => setLoading(false),
    },
  ), [notify]);

  const {
    tabs, setTabs, activeTabId, setActiveTabId, activeSession, activeProfile,
    openProfile, reconnectSession, cloneSession, connectEdited, closeSession, closeTab, closeOthers, closeAll, split,
  } = useSessionTabs({
    snapshot, setSnapshot, setPreferences, preferences, notify, revealModule, loadState,
  });

  useEffect(() => { void loadState(); }, [loadState]);
  useEffect(() => {
    const refreshAppearance = () => applyAppearance(loadAppearance(preferences.theme, preferences.terminalPalette));
    refreshAppearance();
    return subscribeAppearance(refreshAppearance);
  }, [preferences.theme, preferences.terminalPalette]);

  useBackendEvents({ setSnapshot, setTransfers, setPromptQueue });
  useDirectoryIndex(snapshot.sessions);

  useEffect(() => {
    writeStored('preferences', JSON.stringify(preferences));
    document.documentElement.dataset.theme = preferences.theme;
    document.documentElement.style.colorScheme = preferences.theme === 'daylight' ? 'light' : 'dark';
  }, [preferences]);

  useEffect(() => {
    void backend.setVimEnhancedColors(preferences.vimEnhancedColors).catch(() => undefined);
  }, [preferences.vimEnhancedColors]);

  useEffect(() => {
    writeStored('commands', JSON.stringify(savedCommands));
  }, [savedCommands]);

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

  const { osDetection, setOSDetection, osDetectionCancel, detectGroupOperatingSystems } = useOsDetection({ snapshot, loadState, notify });

  useEffect(() => {
    setResourceMetrics(undefined);
    if (!preferences.resourceMetrics || !activeSession || activeSession.state !== 'connected') return;
    return startResourceSampler({
      intervalMs: preferences.metricsInterval * 1000,
      sample: () => backend.getSessionMetrics(activeSession.id),
      onValue: setResourceMetrics,
    });
  }, [activeSession?.id, activeSession?.state, preferences.resourceMetrics, preferences.metricsInterval, metricsReload]);
  const saveProfile = useCallback(async (profile: Profile) => {
    await backend.saveProfile(profile);
    if (!preferences.rememberPasswords) await backend.clearCredentials(profile.id);
    await loadState();
    notify('连接配置已保存', 'success');
  }, [loadState, notify, preferences.rememberPasswords]);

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

  const fullscreen = useCallback(async () => {
    try {
      // WKWebView does not implement the web Fullscreen API; the Wails
      // runtime drives the native window instead.
      const isFullscreen = await WindowIsFullscreen();
      if (isFullscreen) WindowUnfullscreen(); else WindowFullscreen();
    } catch {
      // Browser dev mode has no Wails runtime; fall back to the web API.
      const operation = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.();
      if (operation) void operation.catch((reason) => notify(`无法切换全屏：${errorText(reason)}`, 'error'));
    }
  }, [notify]);

  const toggleFilePanel = () => {
    const opening = !preferences.filePanelOpen;
    setPreferences((value) => ({ ...value, filePanelOpen: opening }));
    if (opening && preferences.filePanelDock !== 'bottom') revealModule('files', preferences.filePanelDock);
  };

  useShortcuts({
    preferences, activeSession, activeTabId, tabs, closeTab, fullscreen, split, toggleRecording,
    toggleFilePanel, revealModule, setActiveTabId, setShowPalette, setProfileEditor, setPreferences,
    setShowCommand, setShowSettings,
  });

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
      await backend.setGroupOrder(mergeSiblingGroupOrder(snapshot.groups, source.parentId || '', ordered.map((item) => item.id)));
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
      const name = `LucasTerm-${new Date().toISOString().slice(0, 10)}.lucas`;
      const picked = preferences.exportAskPath ? await backend.pickSavePath(name) : '';
      if (preferences.exportAskPath && !picked) return;
      const document = addLocalDataToExport(await backend.exportData());
      const saved = await backend.exportDocumentTo(picked, document);
      notify(`连接、历史和常用命令已导出到 ${saved}（不含密码）`, 'success');
    } catch (reason) { notify(`导出失败：${errorText(reason)}`, 'error'); }
  };

  const importData = (data: string, format: string) => runImportData(data, format, {
    notify,
    loadState,
    applySavedCommands: setSavedCommands,
  });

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
    onOpen={(profile, options) => void openProfile(profile, options)}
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
    onClose={() => setPreferences((value) => ({ ...value, filePanelOpen: false }))}
    notify={notify}
  /> : null;
  const moduleDetails: DockModule[] = [
    { id: 'sessions', label: '会话', icon: <Rows3 size={14} /> },
    { id: 'files', label: '文件管理器', icon: <FinderFolder size={15} /> },
    { id: 'resources', label: '资源管理器', icon: <Activity size={14} /> },
    { id: 'history', label: '历史命令', icon: <History size={14} /> },
  ];
  const leftModuleIds = dockModules(preferences, 'left', Boolean(activeSession));
  const rightModuleIds = dockModules(preferences, 'right', Boolean(activeSession));
  const leftModules = moduleDetails.filter((module) => leftModuleIds.includes(module.id));
  const rightModules = moduleDetails.filter((module) => rightModuleIds.includes(module.id));
  const leftModuleKey = leftModuleIds.join(',');
  const rightModuleKey = rightModuleIds.join(',');
  const leftWidth = leftPanel === 'files' ? Math.max(320, preferences.sidebarWidth) : preferences.sidebarWidth;
  const rightWidth = rightPanel === 'files' ? Math.max(320, preferences.resourceWidth) : preferences.resourceWidth;
  const leftMinimum = leftPanel === 'files' ? 320 : 220;
  const rightMinimum = rightPanel === 'files' ? 320 : 300;
  useEffect(() => {
    if (!leftModuleIds.includes(leftPanel)) setLeftPanel(leftModuleIds[0] || 'sessions');
  }, [leftPanel, leftModuleKey]);
  useEffect(() => {
    if (!rightModuleIds.includes(rightPanel)) setRightPanel(rightModuleIds[0] || 'resources');
  }, [rightPanel, rightModuleKey]);

  const resourceContent = (view: 'resources' | 'history') => <ResourcePanel
    sessions={snapshot.sessions.filter((session) => session.state !== 'closed')}
    activeId={activeSession?.id}
    view={view}
    onFocus={(id) => {
      const tab = tabs.find((item) => item.sessionIds.includes(id));
      if (!tab) return;
      setActiveTabId(tab.id);
      setTabs((current) => current.map((item) => item.id === tab.id ? { ...item, activeSessionId: id } : item));
    }}
    onCloseSession={closeSession}
    metrics={resourceMetrics}
    onRefreshMetrics={() => setMetricsReload((value) => value + 1)}
    warnEnabled={preferences.resourceWarnings}
    cpuWarn={preferences.resourceCpuWarn}
    memoryWarn={preferences.resourceMemoryWarn}
    onWarning={(message) => notify(`资源预警：${message}`, 'error')}
    onTerminateProcess={(pid) => {
      if (!activeSession) return;
      void backend.terminateProcess(activeSession.id, pid)
        .then(() => { notify(`已向进程 ${pid} 发送终止信号`, 'success'); setMetricsReload((value) => value + 1); })
        .catch((reason) => notify(`进程操作失败：${errorText(reason)}`, 'error'));
    }}
    onSendCommand={sendActiveCommand}
  />;

  const dockContent = (module: PanelModule) => module === 'sessions' ? sidebarContent
    : module === 'files' ? fileContent
      : resourceContent(module === 'history' ? 'history' : 'resources');

  const toggleModule = (module: PanelModule, side: PanelSide) => {
    const visible = dockModules(preferences, side, Boolean(activeSession)).includes(module);
    if (visible) {
      setPreferences((value) => module === 'sessions' ? { ...value, sidebarOpen: false }
        : module === 'files' ? { ...value, filePanelOpen: false }
          : module === 'resources' ? { ...value, resourcePanelOpen: false }
            : { ...value, historyPanelEnabled: false });
      return;
    }
    if (module === 'files' && !activeSession) { notify('请先打开一个终端会话', 'info'); return; }
    setPreferences((value) => {
      if (module === 'sessions') return { ...value, sidebarOpen: true, sessionDock: side };
      if (module === 'files') return { ...value, filePanelOpen: true, filePanelDock: side };
      if (module === 'resources') return { ...value, resourcePanelOpen: true, resourceDock: side };
      return { ...value, historyPanelEnabled: true, historyDock: side };
    });
    revealModule(module, side);
  };

  return <div className={shellClass}>

    <div className="app-body">
      {leftModules.length > 0 && <>
        <button className="sidebar-scrim" aria-label="关闭左侧面板" onClick={() => toggleModule(leftPanel, 'left')} />
        <div className="sidebar-shell" style={{ width: leftWidth }}>
          <PanelDock side="left" modules={leftModules} active={leftPanel} onChange={setLeftPanel} onOpenSettings={() => setPanelMenuSide('left')}>{dockContent(leftPanel)}</PanelDock>
          <ResizeHandle onDragging={setResizing} axis="x" value={leftWidth} min={leftMinimum} max={520} label="调整左侧面板宽度" onChange={(width) => setPreferences((value) => ({ ...value, sidebarWidth: width }))} />
        </div>
      </>}

      <div className="work-area">
        <div className="workspace-column">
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
          onReconnect={(sessionId, size) => void reconnectSession(sessionId, size)}
          onClone={(sessionId) => void cloneSession(sessionId)}
          onSplit={(direction) => void split(direction)}
          onActiveSession={(tabId, sessionId) => {
            setActiveTabId(tabId);
            setTabs((current) => current.map((tab) => tab.id === tabId ? { ...tab, activeSessionId: sessionId } : tab));
          }}
          onCloseSession={closeSession}
          savedCommands={savedCommands}
          onSavedCommandsChange={setSavedCommands}
          onSendCommand={sendActiveCommand}
          onPreferencesChange={setPreferences}
          />
        {preferences.filePanelOpen && activeSession && preferences.filePanelDock === 'bottom' && <div className="file-shell dock-bottom" style={{ height: preferences.fileBottomHeight }}>
          {fileContent}
          <ResizeHandle onDragging={setResizing} reverse axis="y" value={preferences.fileBottomHeight} min={180} max={560} label="调整文件面板" onChange={(size) => setPreferences((value) => ({ ...value, fileBottomHeight: size }))} />
        </div>}
        </div>
        {rightModules.length > 0 && <div className="resource-shell" style={{ width: rightWidth }}>
          <PanelDock side="right" modules={rightModules} active={rightPanel} onChange={setRightPanel} onOpenSettings={() => setPanelMenuSide('right')}>{dockContent(rightPanel)}</PanelDock>
          <ResizeHandle onDragging={setResizing} reverse axis="x" value={rightWidth} min={rightMinimum} max={520} label="调整资源管理器宽度" onChange={(width) => setPreferences((value) => ({ ...value, resourceWidth: width }))} />
        </div>}
      </div>
    </div>
    <footer className="workspace-status app-status-bar"><div className="status-left"><button className="status-settings-button" aria-label="打开设置" title="设置" onClick={() => setShowSettings(true)}><LucasTermLogo size={22} /></button><VersionBadge /><span className={`status-pill ${activeSession?.state || 'closed'}`}><i />{activeSession?.state || 'offline'}</span>{activeSession && <><span>{activeSession.protocol.toUpperCase()}</span><span>UTF-8</span></>}</div><div className="status-right">{activeSession?.recording && <button className="status-recording" onClick={() => void toggleRecording()}><i />正在录制 · 点击停止</button>}<span>{activeStatusText}</span></div></footer>

    <AppDialogs
      activeSession={activeSession}
      snapshot={snapshot}
      preferences={preferences}
      setPreferences={setPreferences}
      savedCommands={savedCommands}
      setSavedCommands={setSavedCommands}
      transfers={transfers}
      loadState={loadState}
      notify={notify}
      openProfile={openProfile}
      saveProfile={saveProfile}
      connectEdited={connectEdited}
      sendActiveCommand={sendActiveCommand}
      cycleTheme={cycleTheme}
      importData={importData}
      exportData={exportData}
      toggleModule={toggleModule}
      profileEditor={profileEditor}
      setProfileEditor={setProfileEditor}
      groupEditor={groupEditor}
      setGroupEditor={setGroupEditor}
      deleteRequest={deleteRequest}
      setDeleteRequest={setDeleteRequest}
      deleteConfirmed={deleteConfirmed}
      showSettings={showSettings}
      setShowSettings={setShowSettings}
      showAppearance={showAppearance}
      setShowAppearance={setShowAppearance}
      showImport={showImport}
      setShowImport={setShowImport}
      showCommand={showCommand}
      setShowCommand={setShowCommand}
      showPalette={showPalette}
      setShowPalette={setShowPalette}
      showHistory={showHistory}
      setShowHistory={setShowHistory}
      showTransfers={showTransfers}
      setShowTransfers={setShowTransfers}
      promptQueue={promptQueue}
      setPromptQueue={setPromptQueue}
      panelMenuSide={panelMenuSide}
      setPanelMenuSide={setPanelMenuSide}
      osDetection={osDetection}
      setOSDetection={setOSDetection}
      osDetectionCancel={osDetectionCancel}
    />
    <Toasts items={toasts} dismiss={(id) => setToasts((items) => items.filter((item) => item.id !== id))} />
  </div>;
}
