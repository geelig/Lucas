import { useEffect, useState } from 'react';
import { ChevronDown, Clock3, Command, History, Plus, Send, X } from 'lucide-react';
import type { Preferences, SavedCommand } from '../types';
import { listHistory, type HistoryEntry } from '../commandHistory';
import { uid } from '../utils';

const styles = `
.command-dock { flex: none; display: flex; flex-direction: column; border-top: 1px solid var(--line); background: var(--surface); }
.command-dock-tabs { display: flex; align-items: center; height: 31px; padding: 0 6px; border-bottom: 1px solid var(--line); }
.command-dock-tab { display: inline-flex; align-items: center; gap: 5px; height: 100%; padding: 0 10px; border: 0; color: var(--muted); background: transparent; font-size: 11px; }
.command-dock-tab.active { color: var(--text); box-shadow: inset 0 -1px #007acc; }
.command-dock-close { display: grid; place-items: center; width: 27px; height: 27px; margin-left: auto; border: 0; color: var(--muted); background: transparent; }
.command-dock-saved { padding: 5px 8px 7px; }
.command-dock-chips { display: flex; gap: 5px; min-height: 25px; overflow-x: auto; scrollbar-width: none; }
.command-dock-chips::-webkit-scrollbar { display: none; }
.command-chip { display: inline-flex; flex: none; align-items: center; border: 1px solid var(--line); border-radius: 6px; background: var(--surface-2); }
.command-chip > button { height: 24px; padding: 0 6px; border: 0; color: var(--muted); background: transparent; font-size: 10px; }
.command-chip > button:first-child { max-width: 220px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.command-chip-delete { width: 22px; padding: 0 !important; }
.command-editor { display: flex; gap: 6px; margin-top: 5px; }
.command-editor input { flex: 1; min-width: 0; height: 29px; padding: 0 9px; font: 11px var(--font-mono, monospace); }
.command-dock-action { display: inline-flex; align-items: center; gap: 4px; height: 29px; padding: 0 10px; border: 1px solid var(--line); border-radius: 7px; color: var(--text); background: var(--surface-2); font-size: 10px; }
.command-dock-action.primary { color: #fff; background: #007acc; border-color: #007acc; }
.command-history { height: 128px; padding: 4px 8px 7px; overflow-y: auto; }
.command-history-search { width: 100%; height: 26px; margin-bottom: 4px; padding: 0 7px; font-size: 10px; }
.command-history-row { display: flex; align-items: center; gap: 8px; width: 100%; min-height: 29px; padding: 4px 2px; border: 0; border-bottom: 1px solid color-mix(in srgb, var(--line) 55%, transparent); color: var(--muted); background: transparent; text-align: left; }
.command-history-row:hover { color: var(--text); background: var(--surface-2); }
.command-history-row code { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text); font-size: 10px; }
.command-history-row small { flex: none; max-width: 180px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--faint); font-size: 9px; }
.command-history-empty { padding: 18px; color: var(--faint); text-align: center; font-size: 10px; }
`;

export function CommandDock({ preferences, onPreferencesChange, savedCommands, onSavedChange, onSend }: {
  preferences: Preferences; onPreferencesChange: (value: Preferences) => void;
  savedCommands: SavedCommand[]; onSavedChange: (value: SavedCommand[]) => void;
  onSend: (command: string) => Promise<boolean>;
}) {
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState('');
  const [entries, setEntries] = useState<HistoryEntry[]>(() => listHistory());
  const tab = preferences.commandPanelTab === 'history' && preferences.historyPanelEnabled ? 'history' : 'saved';
  useEffect(() => {
    const update = () => setEntries(listHistory());
    window.addEventListener('hamel:history-changed', update);
    return () => window.removeEventListener('hamel:history-changed', update);
  }, []);

  const send = async () => {
    const command = value.trim();
    if (!command || busy) return;
    setBusy(true);
    try { if (await onSend(command)) setValue(''); } finally { setBusy(false); }
  };
  const save = () => {
    const command = value.trim();
    if (!command) return;
    const name = command.split(/\s+/).slice(0, 4).join(' ').slice(0, 32);
    onSavedChange([...savedCommands, { id: uid(), name, command }]);
  };
  const selectTab = (next: 'saved' | 'history') => onPreferencesChange({ ...preferences, commandPanelTab: next });
  const visibleHistory = entries.filter((entry) => !query.trim() || `${entry.command} ${entry.sessionName}`.toLowerCase().includes(query.trim().toLowerCase())).slice(0, 30);

  return <section className="command-dock" aria-label="终端命令面板">
    <style>{styles}</style>
    <div className="command-dock-tabs" role="tablist">
      <button className={`command-dock-tab ${tab === 'saved' ? 'active' : ''}`} role="tab" aria-selected={tab === 'saved'} onClick={() => selectTab('saved')}><Command size={13} />常用命令</button>
      {preferences.historyPanelEnabled && <button className={`command-dock-tab ${tab === 'history' ? 'active' : ''}`} role="tab" aria-selected={tab === 'history'} onClick={() => selectTab('history')}><History size={13} />历史命令</button>}
      <button className="command-dock-close" aria-label="收起命令面板" title="收起命令面板，可在设置中重新开启" onClick={() => onPreferencesChange({ ...preferences, commandPanelOpen: false })}><ChevronDown size={15} /></button>
    </div>
    {tab === 'saved' ? <div className="command-dock-saved">
      <div className="command-dock-chips">
        {savedCommands.map((item) => <span className="command-chip" key={item.id}><button title={item.command} onClick={() => void onSend(item.command)}>{item.name}</button><button className="command-chip-delete" aria-label={`删除常用命令 ${item.name}`} onClick={() => onSavedChange(savedCommands.filter((command) => command.id !== item.id))}><X size={11} /></button></span>)}
      </div>
      <div className="command-editor">
        <input aria-label="常用命令输入" value={value} onChange={(event) => setValue(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); void send(); } if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') { event.preventDefault(); save(); } }} placeholder="输入命令，回车发送；点击保存加入常用命令" spellCheck={false} />
        <button className="command-dock-action primary" disabled={busy || !value.trim()} onClick={() => void send()}><Send size={12} />发送</button>
        <button className="command-dock-action" disabled={!value.trim()} onClick={save}><Plus size={12} />保存</button>
      </div>
    </div> : <div className="command-history">
      <input className="command-history-search" aria-label="筛选底部历史命令" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="筛选历史命令或会话" />
      {visibleHistory.map((entry) => <button className="command-history-row" key={entry.id} title={`点击发送：${entry.command}`} onClick={() => void onSend(entry.command)}><Clock3 size={12} /><code>{entry.command}</code><small>{entry.sessionName} · {new Date(entry.time).toLocaleString('zh-CN', { hour12: false })}</small></button>)}
      {!visibleHistory.length && <div className="command-history-empty">暂无匹配的历史命令</div>}
    </div>}
  </section>;
}
