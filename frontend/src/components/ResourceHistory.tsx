import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, Clock3, History, Search, Send } from 'lucide-react';
import { listHistory, type HistoryEntry } from '../commandHistory';
import { ResizeHandle } from './ResizeHandle';

interface ResourceHistoryProps {
  onSendCommand: (command: string) => Promise<boolean>;
  width?: number;
  onResizeWidth?: (width: number) => void;
}

const styles = `
.resource-history { position: relative; flex: 0 0 220px; min-width: 0; display: flex; flex-direction: column; border-left: 1px solid var(--line, rgba(255,255,255,.07)); background: color-mix(in srgb, var(--surface-2, #2c2c2e) 28%, transparent); }
.resource-history.collapsed { flex-basis: 34px; }
.resource-history-heading { flex: none; display: flex; align-items: center; width: 100%; height: 34px; padding: 0 7px; border: 0; color: var(--muted, #9898a0); background: transparent; font-size: 10px; font-weight: 600; text-align: left; cursor: pointer; }
.resource-history-heading:hover { color: var(--text, #f5f5f7); background: color-mix(in srgb, var(--surface-3, #3a3a3c) 32%, transparent); }
.resource-history-heading > svg:first-child { margin-right: 7px; color: var(--resource-accent); }
.resource-history-heading > svg:last-child { margin-left: 8px; }
.resource-history-title { flex: 1; }
.resource-history-count { min-width: 18px; padding: 1px 5px; border-radius: 8px; color: var(--faint, #7c7c84); background: color-mix(in srgb, var(--surface-3, #3a3a3c) 48%, transparent); font-size: 9px; font-weight: 500; text-align: center; font-variant-numeric: tabular-nums; }
.resource-history-body { flex: 1; min-height: 0; display: flex; flex-direction: column; padding: 0 9px 7px; }
.resource-history-search { flex: none; display: flex; align-items: center; gap: 6px; height: 27px; padding: 0 7px; border: 1px solid var(--line, rgba(255,255,255,.07)); border-radius: 7px; color: var(--faint, #7c7c84); background: color-mix(in srgb, var(--surface, #1c1c1e) 65%, transparent); }
.resource-history-search:focus-within { border-color: color-mix(in srgb, var(--resource-accent) 45%, transparent); }
.resource-history-search input { flex: 1; min-width: 0; height: 100%; padding: 0; border: 0; outline: 0; color: var(--text, #f5f5f7); background: transparent; font-size: 10px; }
.resource-history-search input::placeholder { color: var(--faint, #7c7c84); }
.resource-history-list { flex: 1; min-height: 0; margin-top: 3px; overflow-y: auto; overscroll-behavior: contain; scrollbar-width: thin; }
.resource-history-row { display: flex; align-items: center; gap: 7px; width: 100%; min-height: 37px; padding: 4px 5px; border: 0; border-bottom: 1px solid color-mix(in srgb, var(--line, rgba(255,255,255,.07)) 65%, transparent); border-radius: 5px; color: var(--muted, #9898a0); background: transparent; text-align: left; cursor: pointer; }
.resource-history-row:hover:not(:disabled) { color: var(--resource-accent); background: color-mix(in srgb, var(--resource-accent) 7%, transparent); }
.resource-history-row:disabled { opacity: .55; cursor: wait; }
.resource-history-row > svg { flex: none; }
.resource-history-command { flex: 1; min-width: 0; }
.resource-history-command code { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text, #e8e8ed); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 10px; }
.resource-history-command small { display: block; margin-top: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--faint, #7c7c84); font-size: 8px; }
.resource-history-empty { flex: 1; display: grid; place-items: center; padding: 10px; color: var(--faint, #7c7c84); font-size: 9px; line-height: 1.5; text-align: center; }
.resource-history-status { flex: none; margin: 3px 2px 0; color: var(--danger, #ff453a); font-size: 9px; }
`;

export function filterResourceHistory(entries: HistoryEntry[], query: string, limit = 30): HistoryEntry[] {
  const needle = query.trim().toLocaleLowerCase();
  return entries.filter((entry) => !needle
    || entry.command.toLocaleLowerCase().includes(needle)
    || entry.sessionName.toLocaleLowerCase().includes(needle)).slice(0, limit);
}

export function ResourceHistory({ onSendCommand, width = 220, onResizeWidth }: ResourceHistoryProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [query, setQuery] = useState('');
  const [entries, setEntries] = useState<HistoryEntry[]>(() => listHistory());
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [sendFailed, setSendFailed] = useState(false);
  const visibleEntries = useMemo(() => filterResourceHistory(entries, query), [entries, query]);

  useEffect(() => {
    const update = () => setEntries(listHistory());
    window.addEventListener('lucas:history-changed', update);
    return () => window.removeEventListener('lucas:history-changed', update);
  }, []);

  const send = async (entry: HistoryEntry) => {
    if (pendingId) return;
    setPendingId(entry.id);
    setSendFailed(false);
    try {
      const sent = await onSendCommand(entry.command);
      setSendFailed(!sent);
    } catch {
      setSendFailed(true);
    } finally {
      setPendingId(null);
    }
  };

  return <section className={`resource-history${collapsed ? ' collapsed' : ''}`} aria-label="命令历史" style={{ flexBasis: collapsed ? 34 : width }}>
    <style>{styles}</style>
    {!collapsed && onResizeWidth && <ResizeHandle axis="x" reverse value={width} min={160} max={420} label="调整历史命令栏宽度" onChange={onResizeWidth} />}
    <button
      type="button"
      className="resource-history-heading"
      aria-expanded={!collapsed}
      aria-controls="resource-history-content"
      onClick={() => setCollapsed((value) => !value)}
      title={collapsed ? '展开命令历史' : '收起命令历史'}
    >
      <History size={13} aria-hidden="true" />
      <span className="resource-history-title">命令历史</span>
      <span className="resource-history-count" aria-label={`${entries.length} 条历史命令`}>{entries.length}</span>
      {collapsed ? <ChevronUp size={13} aria-hidden="true" /> : <ChevronDown size={13} aria-hidden="true" />}
    </button>
    {!collapsed && <div id="resource-history-content" className="resource-history-body">
      <label className="resource-history-search">
        <Search size={12} aria-hidden="true" />
        <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索命令或会话" aria-label="搜索历史命令" spellCheck={false} />
      </label>
      <div className="resource-history-list" aria-label="最近命令">
        {visibleEntries.map((entry) => <button
          type="button"
          className="resource-history-row"
          key={entry.id}
          disabled={pendingId !== null}
          title={`点击发送：${entry.command}`}
          onClick={() => void send(entry)}
        >
          <Clock3 size={12} aria-hidden="true" />
          <span className="resource-history-command">
            <code>{entry.command}</code>
            <small>{entry.sessionName || '未知会话'} · {new Date(entry.time).toLocaleTimeString('zh-CN', { hour12: false })}</small>
          </span>
          <Send size={11} aria-hidden="true" />
        </button>)}
        {!visibleEntries.length && <div className="resource-history-empty">
          {entries.length ? '没有匹配的历史命令' : '暂无历史命令，在终端执行命令后会显示在这里'}
        </div>}
      </div>
      {sendFailed && <p className="resource-history-status" role="status">发送失败，请检查当前终端连接</p>}
    </div>}
  </section>;
}

export default ResourceHistory;
