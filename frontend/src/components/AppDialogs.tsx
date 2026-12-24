import type { Dispatch, SetStateAction } from 'react';
import type { Preferences, Profile, PromptRequest, SavedCommand, Session, Snapshot, Transfer } from '../types';
import type { DeleteRequest, GroupEditor, OSDetectionState, ProfileEditor } from '../appTypes';
import { dockModules, type PanelModule, type PanelSide } from '../preferences';
import { backend } from '../backend';
import { errorText, sendBatchCommand } from '../appHelpers';
import { uid } from '../utils';
import { addHistory } from '../commandHistory';
import { ProfileDialog } from './ProfileDialog';
import { SettingsDialog } from './SettingsDialog';
import { CommandDialog, type CommandSendResult } from './CommandDialog';
import { CommandPalette, GroupDialog, ImportDialog, PromptDialog } from './MiscDialogs';
import { ConfirmDialog, Modal } from './UI';
import { PanelMenu } from './PanelMenu';
import { HistoryDialog } from './HistoryDialog';
import { TransfersDialog } from './TransfersDialog';
import { AppearanceStudio } from './AppearanceStudio';

export interface AppDialogsProps {
  activeSession?: Session;
  snapshot: Snapshot;
  preferences: Preferences;
  setPreferences: Dispatch<SetStateAction<Preferences>>;
  savedCommands: SavedCommand[];
  setSavedCommands: Dispatch<SetStateAction<SavedCommand[]>>;
  transfers: Transfer[];
  loadState: (announce?: boolean) => Promise<void>;
  notify: (message: string, tone?: 'info' | 'success' | 'error') => void;
  openProfile: (profile: Profile) => Promise<void>;
  saveProfile: (profile: Profile) => Promise<void>;
  connectEdited: (profile: Profile, save: boolean) => Promise<void>;
  sendActiveCommand: (command: string) => Promise<boolean>;
  cycleTheme: () => void;
  importData: (data: string, format: string) => Promise<void>;
  exportData: () => Promise<void>;
  toggleModule: (module: PanelModule, side: PanelSide) => void;
  profileEditor?: ProfileEditor;
  setProfileEditor: Dispatch<SetStateAction<ProfileEditor | undefined>>;
  groupEditor?: GroupEditor;
  setGroupEditor: Dispatch<SetStateAction<GroupEditor | undefined>>;
  deleteRequest?: DeleteRequest;
  setDeleteRequest: Dispatch<SetStateAction<DeleteRequest | undefined>>;
  deleteConfirmed: () => Promise<void>;
  showSettings: boolean;
  setShowSettings: Dispatch<SetStateAction<boolean>>;
  showAppearance: boolean;
  setShowAppearance: Dispatch<SetStateAction<boolean>>;
  showImport: boolean;
  setShowImport: Dispatch<SetStateAction<boolean>>;
  showCommand: boolean;
  setShowCommand: Dispatch<SetStateAction<boolean>>;
  showPalette: boolean;
  setShowPalette: Dispatch<SetStateAction<boolean>>;
  showHistory: boolean;
  setShowHistory: Dispatch<SetStateAction<boolean>>;
  showTransfers: boolean;
  setShowTransfers: Dispatch<SetStateAction<boolean>>;
  promptQueue: PromptRequest[];
  setPromptQueue: Dispatch<SetStateAction<PromptRequest[]>>;
  panelMenuSide: PanelSide | null;
  setPanelMenuSide: Dispatch<SetStateAction<PanelSide | null>>;
  osDetection?: OSDetectionState;
  setOSDetection: Dispatch<SetStateAction<OSDetectionState | undefined>>;
  osDetectionCancel: { current: boolean };
}

export async function sendCommandIndividually(
  command: string,
  ids: string[],
  guard: { enabled: boolean; rules: string },
  write: (id: string, data: string) => Promise<void>,
): Promise<CommandSendResult> {
  const settled = await Promise.allSettled(ids.map((id) => sendBatchCommand(command, [id], guard, write)));
  const result: CommandSendResult = { succeeded: [], failed: [] };
  settled.forEach((item, index) => {
    if (item.status === 'fulfilled') result.succeeded.push(ids[index]);
    else result.failed.push({ id: ids[index], error: errorText(item.reason) });
  });
  return result;
}

/** Aggregates every app-level modal so App.tsx only keeps layout wiring. */
export function AppDialogs({
  activeSession, snapshot, preferences, setPreferences, savedCommands, setSavedCommands, transfers,
  loadState, notify, openProfile, saveProfile, connectEdited, sendActiveCommand, cycleTheme,
  importData, exportData, toggleModule, profileEditor, setProfileEditor, groupEditor, setGroupEditor,
  deleteRequest, setDeleteRequest, deleteConfirmed, showSettings, setShowSettings, showAppearance,
  setShowAppearance, showImport, setShowImport, showCommand, setShowCommand, showPalette, setShowPalette,
  showHistory, setShowHistory, showTransfers, setShowTransfers, promptQueue, setPromptQueue,
  panelMenuSide, setPanelMenuSide, osDetection, setOSDetection, osDetectionCancel,
}: AppDialogsProps) {
  const prompt = promptQueue[0];
  return <>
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
        } catch (reason) { notify(`保存分组失败：${errorText(reason)}`, 'error'); throw reason; }
      }}
    />}
    {deleteRequest && <ConfirmDialog
      title={`删除${deleteRequest.kind === 'profile' ? '连接' : '分组'}“${deleteRequest.name}”？`}
      message={deleteRequest.kind === 'profile' ? '连接配置将被删除，已打开的终端不受影响。' : '分组及其组织关系将被移除，请确认不再需要。'}
      onClose={() => setDeleteRequest(undefined)}
      onConfirm={() => void deleteConfirmed()}
    />}
    {showSettings && <SettingsDialog preferences={preferences} onChange={setPreferences} onClose={() => setShowSettings(false)} onImport={() => { setShowSettings(false); setShowImport(true); }} onExport={() => { setShowSettings(false); void exportData(); }} onCustomize={() => { setShowSettings(false); setShowAppearance(true); }} onOpenPalette={() => { setShowSettings(false); setShowPalette(true); }} onOpenHistory={() => { setShowSettings(false); setShowHistory(true); }} onOpenTransfers={() => { setShowSettings(false); setShowTransfers(true); }} onOpenShell={() => { setShowSettings(false); setProfileEditor({ protocol: 'local' }); }} onNewConnection={() => { setShowSettings(false); setProfileEditor({}); }} onRefreshProfiles={() => { void loadState(true); }} />}
    {showAppearance && <AppearanceStudio preferences={preferences} onChange={setPreferences} onClose={() => setShowAppearance(false)} />}
    {showImport && <ImportDialog onImport={importData} onClose={() => setShowImport(false)} />}
    {showCommand && <CommandDialog
      sessions={snapshot.sessions}
      activeSessionId={activeSession?.id}
      saved={savedCommands}
      onSavedChange={setSavedCommands}
      onClose={() => setShowCommand(false)}
      onSend={async (command, ids) => {
        const result = await sendCommandIndividually(command, ids, { enabled: preferences.commandGuard, rules: preferences.commandRules }, backend.write);
        if (result.succeeded.length) {
          addHistory(command, activeSession?.name || '批量发送');
          notify(`命令已发送到 ${result.succeeded.length} 个会话${result.failed.length ? `，${result.failed.length} 个失败` : ''}`, result.failed.length ? 'info' : 'success');
        }
        return result;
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
    {panelMenuSide && <PanelMenu
      side={panelMenuSide}
      modules={{
        sessions: dockModules(preferences, panelMenuSide, Boolean(activeSession)).includes('sessions'),
        files: dockModules(preferences, panelMenuSide, Boolean(activeSession)).includes('files'),
        resources: dockModules(preferences, panelMenuSide, Boolean(activeSession)).includes('resources'),
        history: dockModules(preferences, panelMenuSide, Boolean(activeSession)).includes('history'),
      }}
      onToggleModule={(module) => toggleModule(module, panelMenuSide)}
      onOpenSettings={() => setShowSettings(true)} onSender={() => setShowCommand(true)}
      onNewConnection={() => setProfileEditor({})}
      onShell={() => setProfileEditor({ protocol: 'local' })} onTransfers={() => setShowTransfers(true)}
      onClose={() => setPanelMenuSide(null)}
    />}
    {showHistory && <HistoryDialog onClose={() => setShowHistory(false)} onSend={(command) => { void sendActiveCommand(command); }} />}
    {showTransfers && <TransfersDialog transfers={transfers} onCancel={(id) => void backend.cancelTransfer(id)} onClose={() => setShowTransfers(false)} />}
    {osDetection && <Modal title="检测所有操作系统" subtitle={`${osDetection.groupName} · 逐台检测，每台最多 8 秒`} onClose={() => { osDetectionCancel.current = true; setOSDetection((current) => current ? { ...current, cancelling: true } : current); }} footer={<button className="button secondary" disabled={osDetection.cancelling} onClick={() => { osDetectionCancel.current = true; setOSDetection((current) => current ? { ...current, cancelling: true } : current); }}>取消检测</button>}><div aria-live="polite"><p>正在检测：{osDetection.current}</p><p>成功 {osDetection.done} 台 · 失败 {osDetection.failed} 台 · 共 {osDetection.total} 台</p>{osDetection.cancelling && <p>正在取消，当前连接结束后停止…</p>}</div></Modal>}
  </>;
}
