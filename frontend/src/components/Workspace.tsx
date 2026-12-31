import { useRef, useState } from 'react';
import { ClipboardPaste, Columns2, CopyPlus, Plus, Rows2, Search, Square, SquareTerminal, X } from 'lucide-react';
import type { Preferences, Profile, SavedCommand, Session, WorkTab } from '../types';
import { protocolInfo, sessionDisplayName } from '../utils';
import { CommandDock } from './CommandDock';
import { TerminalView, type TerminalHandle } from './TerminalView';
import { IconButton } from './UI';
import { Welcome } from './Welcome';

interface Props {
  tabs: WorkTab[]; activeTabId: string; sessions: Session[]; profiles: Profile[]; preferences: Preferences;
  onTab: (id: string) => void; onCloseTab: (id: string) => void; onCloseOthers: (id: string) => void; onCloseAll: () => void;
  onNew: () => void; onOpen: (profile: Profile) => void; onNewProtocol: (protocol: Profile['protocol']) => void;
  onReconnect: (sessionId: string, size: { cols: number; rows: number }) => void;
  onClone: (sessionId: string) => void;
  onSplit: (direction: WorkTab['split']) => void; onActiveSession: (tabId: string, sessionId: string) => void;
  onCloseSession: (sessionId: string) => void;
  savedCommands: SavedCommand[]; onSavedCommandsChange: (value: SavedCommand[]) => void;
  onSendCommand: (command: string) => Promise<boolean>; onPreferencesChange: (value: Preferences) => void;
}

export function Workspace(props: Props) {
  const { tabs, activeTabId, sessions, profiles, preferences } = props;
  const terminalRefs = useRef(new Map<string, TerminalHandle>());
  const [terminalMenu, setTerminalMenu] = useState<{ sessionId?: string; tabId?: string; x: number; y: number }>();
  const activeTab = tabs.find((tab) => tab.id === activeTabId);
  const activeSession = sessions.find((session) => session.id === activeTab?.activeSessionId);

  if (!tabs.length) return <main className="workspace welcome-workspace">
    <Welcome profiles={profiles} onNew={props.onNewProtocol} onOpen={props.onOpen} />
    {preferences.commandPanelOpen && <CommandDock savedCommands={props.savedCommands} onSavedChange={props.onSavedCommandsChange} onSend={props.onSendCommand} onCollapse={() => props.onPreferencesChange({ ...preferences, commandPanelOpen: false })} />}
  </main>;

  return <main className="workspace">
    <header className="workspace-header">
      <div className="tab-strip" role="tablist">{tabs.map((tab) => {
        const session = sessions.find((item) => item.id === tab.sessionIds[0]);
        const profile = profiles.find((item) => item.id === session?.profileId);
        if (!session) return null;
        return <div key={tab.id} role="tab" aria-selected={tab.id === activeTabId} tabIndex={0} className={`work-tab ${tab.id === activeTabId ? 'active' : ''}`} onClick={() => props.onTab(tab.id)} onKeyDown={(event) => { if (event.key === 'Enter') props.onTab(tab.id); }} onContextMenu={(event) => { event.preventDefault(); setTerminalMenu({ tabId: tab.id, sessionId: tab.activeSessionId || tab.sessionIds[0], x: event.clientX, y: event.clientY }); }}>
          <span className={`tab-status status-${session.state}`} /><span className="tab-protocol">{session.protocol.toUpperCase()}</span><strong title={session.name}>{sessionDisplayName(session, profile)}</strong>{tab.sessionIds.length > 1 && <span className="split-count">{tab.sessionIds.length}</span>}{session.recording && <span className="recording-dot" title="正在录制" />}<IconButton label={`关闭 ${session.name}`} onClick={(event) => { event.stopPropagation(); props.onCloseTab(tab.id); }}><X size={13} /></IconButton>
        </div>;
      })}<IconButton label="新建连接" className="add-tab" onClick={props.onNew}><Plus size={17} /></IconButton></div>
      <div className="workspace-actions">
        <IconButton label={preferences.commandPanelOpen ? '收起常用命令' : '展开常用命令'} className={preferences.commandPanelOpen ? 'commands-toggle active' : 'commands-toggle'} disabled={!activeSession} onClick={() => props.onPreferencesChange({ ...preferences, commandPanelOpen: !preferences.commandPanelOpen })}><SquareTerminal size={16} /></IconButton>
        <span className="toolbar-separator" />
        <IconButton label="向右分屏 (⌘\)" disabled={!activeSession} onClick={() => props.onSplit('vertical')}><Columns2 size={16} /></IconButton>
        <IconButton label="向下分屏 (⌘⇧\)" disabled={!activeSession} onClick={() => props.onSplit('horizontal')}><Rows2 size={16} /></IconButton>
        <span className="toolbar-separator" />
        <IconButton label="在终端中查找 (⌘F)" disabled={!activeSession} onClick={() => { if (activeSession) terminalRefs.current.get(activeSession.id)?.search(); }}><Search size={16} /></IconButton>
      </div>
    </header>
    <div className="terminal-stage">
      {tabs.map((tab) => <div key={tab.id} className={`tab-panes split-${tab.split} ${tab.id === activeTabId ? 'visible' : 'hidden'}`}>
        {tab.sessionIds.map((sessionId) => {
          const session = sessions.find((item) => item.id === sessionId);
          if (!session) return null;
          const profile = profiles.find((item) => item.id === session.profileId);
          return <section key={session.id} className={`terminal-pane ${tab.activeSessionId === session.id ? 'active' : ''}`}>
            {tab.sessionIds.length > 1 && <div className="pane-caption" onClick={() => props.onActiveSession(tab.id, session.id)}><span className={`status-pill ${session.state}`}><i />{session.state}</span><span title={session.name}>{sessionDisplayName(session, profile)}</span><small>{profile?.host || protocolInfo[session.protocol].label}</small><div className="pane-caption-actions">{session.recording && <span className="record-label"><i />REC</span>}<IconButton label="关闭窗格" onClick={() => props.onCloseSession(session.id)}><X size={13} /></IconButton></div></div>}
            <TerminalView ref={(handle) => { if (handle) terminalRefs.current.set(session.id, handle); else terminalRefs.current.delete(session.id); }} session={session} preferences={preferences} active={tab.id === activeTabId && tab.activeSessionId === session.id} onActivate={() => props.onActiveSession(tab.id, session.id)} onReconnect={(size) => props.onReconnect(session.id, size)} onContextMenu={(event) => { event.preventDefault(); setTerminalMenu({ sessionId: session.id, x: event.clientX, y: event.clientY }); }} />
          </section>;
        })}
      </div>)}
    </div>
    {activeSession && preferences.commandPanelOpen && <CommandDock savedCommands={props.savedCommands} onSavedChange={props.onSavedCommandsChange} onSend={props.onSendCommand} onCollapse={() => props.onPreferencesChange({ ...preferences, commandPanelOpen: false })} />}
    {terminalMenu && <><button className="menu-dismiss" onClick={() => setTerminalMenu(undefined)} onContextMenu={(event) => { event.preventDefault(); setTerminalMenu(undefined); }} aria-label="关闭终端菜单" /><div className="context-menu" style={{ left: Math.min(terminalMenu.x, window.innerWidth - 220), top: Math.min(terminalMenu.y, window.innerHeight - (terminalMenu.tabId ? 290 : 190)) }}>
      {terminalMenu.sessionId && <button onClick={() => { props.onClone(terminalMenu.sessionId!); setTerminalMenu(undefined); }}><CopyPlus size={14} />克隆终端</button>}
      {terminalMenu.sessionId && !terminalMenu.tabId && <button onClick={() => { terminalRefs.current.get(terminalMenu.sessionId!)?.paste(); setTerminalMenu(undefined); }}><ClipboardPaste size={14} />粘贴</button>}
      {terminalMenu.sessionId && <button onClick={() => { terminalRefs.current.get(terminalMenu.sessionId!)?.search(); setTerminalMenu(undefined); }}><Search size={14} />在终端中查找</button>}
      {terminalMenu.tabId && <div className="menu-separator" />}
      {terminalMenu.tabId && <button onClick={() => { props.onCloseTab(terminalMenu.tabId!); setTerminalMenu(undefined); }}><Square size={14} />关闭标签页</button>}
      {terminalMenu.tabId && <button onClick={() => { props.onCloseOthers(terminalMenu.tabId!); setTerminalMenu(undefined); }}><Columns2 size={14} />关闭其他标签页</button>}
      {terminalMenu.tabId && <button onClick={() => { props.onCloseAll(); setTerminalMenu(undefined); }}><X size={14} />关闭全部标签页</button>}
      {!terminalMenu.tabId && terminalMenu.sessionId && <button onClick={() => { props.onCloseSession(terminalMenu.sessionId!); setTerminalMenu(undefined); }}><X size={14} />关闭此会话</button>}
    </div></>}
  </main>;
}
