import { useEffect, useState, type CSSProperties } from 'react';
import { Activity, Clock3, Disc3, Folder, Link2, MonitorUp, Radio, X } from 'lucide-react';
import type { Protocol, Session, SessionState } from '../types';
import { SystemIcon } from './SystemIcon';

export interface ResourcePanelProps {
  sessions: Session[];
  activeId?: string;
  onFocus: (id: string) => void;
  onCloseSession: (id: string) => void;
  onClose: () => void;
}

// These fields are supplied by newer backends without changing the current Session contract.
type SessionDetails = Session & {
  address?: string;
  host?: string;
  port?: number;
  username?: string;
  serialPort?: string;
  openedAt?: string | number;
  os?: string;
  platform?: string;
};

const protocolLabels: Record<Protocol, string> = {
  local: 'LOCAL',
  ssh: 'SSH',
  telnet: 'TELNET',
  serial: 'SERIAL',
  ftp: 'FTP',
};

const stateLabels: Record<SessionState, string> = {
  connecting: '连接中',
  connected: '在线',
  disconnected: '已断开',
  error: '连接异常',
  closed: '已关闭',
};

function addressOf(session: SessionDetails) {
  if (session.address?.trim()) return session.address;
  if (session.protocol === 'local') return session.host || '本机';
  if (session.protocol === 'serial') return session.serialPort || '串口设备';
  if (!session.host) return '地址未同步';
  return `${session.username ? `${session.username}@` : ''}${session.host}${session.port ? `:${session.port}` : ''}`;
}

function openedTimestamp(value: SessionDetails['openedAt']) {
  if (value === undefined || value === '') return undefined;
  const numericValue = typeof value === 'number' ? value : /^\d+(?:\.\d+)?$/.test(value) ? Number(value) : undefined;
  if (numericValue !== undefined) {
    const milliseconds = numericValue > 0 && numericValue < 1_000_000_000_000 ? numericValue * 1000 : numericValue;
    return Number.isFinite(milliseconds) ? milliseconds : undefined;
  }
  if (typeof value !== 'string') return undefined;
  const timestamp = Date.parse(value);
  return Number.isNaN(timestamp) ? undefined : timestamp;
}

function formatDuration(milliseconds: number) {
  const totalSeconds = Math.max(0, Math.floor(milliseconds / 1000));
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const time = [hours, minutes, seconds].map((part) => String(part).padStart(2, '0')).join(':');
  return days ? `${days}天 ${time}` : time;
}

function openedTimeLabel(timestamp: number) {
  return new Date(timestamp).toLocaleString('zh-CN', { hour12: false });
}

const styles = `
.resource-panel {
  --resource-accent: var(--mint, #0a84ff);
  width: 304px;
  flex: 0 0 304px;
  min-height: 0;
  margin: 8px 12px 12px 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  color: var(--text, #f5f5f7);
  background: color-mix(in srgb, var(--surface, #1c1c1e) 94%, transparent);
  border: 1px solid var(--line, rgba(255,255,255,.09));
  border-radius: 18px;
  box-shadow: 0 12px 36px rgba(0,0,0,.12);
}
.resource-panel *, .resource-panel *::before { box-sizing: border-box; }
.resource-header { display: flex; align-items: center; gap: 11px; padding: 19px 16px 15px; }
.resource-heading-icon { width: 34px; height: 34px; display: grid; place-items: center; flex: none; color: var(--resource-accent); border: 1px solid color-mix(in srgb, var(--resource-accent) 18%, transparent); border-radius: 11px; background: color-mix(in srgb, var(--resource-accent) 9%, transparent); }
.resource-heading { flex: 1; min-width: 0; }
.resource-heading span { display: block; margin-bottom: 4px; color: var(--muted, #8e8e93); font-size: 9px; font-weight: 650; letter-spacing: .13em; }
.resource-heading h2 { margin: 0; font-size: 17px; line-height: 1.2; letter-spacing: -.025em; }
.resource-close, .resource-card-close { display: inline-grid; place-items: center; padding: 0; border: 0; color: var(--muted, #8e8e93); background: transparent; cursor: pointer; }
.resource-close { width: 30px; height: 30px; border-radius: 9px; }
.resource-close:hover, .resource-card-close:hover { color: var(--text, #f5f5f7); background: var(--surface-3, rgba(120,120,128,.2)); }
.resource-stats { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 7px; padding: 0 12px 14px; }
.resource-stat { min-width: 0; padding: 10px 9px 9px; border: 1px solid var(--line, rgba(255,255,255,.08)); border-radius: 12px; background: color-mix(in srgb, var(--surface-2, #2c2c2e) 58%, transparent); }
.resource-stat-label { display: flex; align-items: center; gap: 5px; color: var(--muted, #9898a0); font-size: 9px; white-space: nowrap; }
.resource-stat-label svg { color: var(--resource-accent); }
.resource-stat strong { display: block; margin-top: 6px; font-size: 20px; line-height: 1; font-variant-numeric: tabular-nums; letter-spacing: -.04em; }
.resource-stat-recording .resource-stat-label svg { color: var(--danger, #ff453a); }
.resource-section-title { display: flex; align-items: center; justify-content: space-between; padding: 10px 16px 8px; color: var(--muted, #9898a0); border-top: 1px solid var(--line, rgba(255,255,255,.08)); font-size: 10px; font-weight: 600; }
.resource-section-title span:last-child { color: var(--faint, #72727a); font-size: 9px; font-weight: 450; }
.resource-list { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 8px; overflow-y: auto; padding: 2px 10px 12px; }
.resource-card { position: relative; flex: none; overflow: hidden; border: 1px solid var(--line, rgba(255,255,255,.08)); border-radius: 14px; background: color-mix(in srgb, var(--surface-2, #2c2c2e) 64%, transparent); transition: border-color .16s ease, background .16s ease, transform .16s ease; }
.resource-card:hover { border-color: var(--line-strong, rgba(255,255,255,.16)); background: var(--surface-2, #2c2c2e); }
.resource-card.active { border-color: color-mix(in srgb, var(--resource-accent) 40%, transparent); background: color-mix(in srgb, var(--resource-accent) 6%, var(--surface-2, #2c2c2e)); box-shadow: inset 3px 0 0 var(--resource-accent); }
.resource-card-focus { width: 100%; display: block; padding: 12px; border: 0; color: inherit; background: transparent; text-align: left; cursor: pointer; }
.resource-card-top { display: flex; align-items: center; gap: 9px; padding-right: 25px; }
.resource-system { width: 33px; height: 33px; display: grid; place-items: center; flex: none; color: var(--system-icon-color, var(--muted)); border: 1px solid color-mix(in srgb, currentColor 15%, transparent); border-radius: 10px; background: color-mix(in srgb, currentColor 8%, transparent); }
.resource-system .system-icon { display: inline-flex; align-items: center; justify-content: center; color: var(--system-icon-color, currentColor); line-height: 0; }
.resource-card-identity { min-width: 0; flex: 1; }
.resource-card-title { display: flex; align-items: center; gap: 6px; min-width: 0; }
.resource-card-title strong { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; font-weight: 600; }
.resource-protocol { flex: none; color: var(--faint, #7c7c84); font-size: 8px; font-weight: 700; letter-spacing: .08em; }
.resource-address { display: block; margin-top: 4px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--muted, #a1a1a8); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 9px; }
.resource-card-close { position: absolute; z-index: 1; top: 9px; right: 8px; width: 25px; height: 25px; border-radius: 7px; opacity: .7; }
.resource-card:hover .resource-card-close, .resource-card-close:focus-visible { opacity: 1; }
.resource-meta { display: grid; gap: 7px; margin-top: 11px; padding-top: 10px; border-top: 1px solid var(--line, rgba(255,255,255,.07)); }
.resource-meta-row { min-width: 0; display: flex; align-items: center; gap: 7px; color: var(--muted, #9898a0); font-size: 9px; }
.resource-meta-row > svg { flex: none; color: var(--faint, #7c7c84); }
.resource-meta-value { min-width: 0; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text, #e8e8ed); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 9px; }
.resource-runtime { flex: none; margin-left: auto; color: var(--text, #e8e8ed); font-variant-numeric: tabular-nums; }
.resource-card-footer { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 11px; }
.resource-state { display: inline-flex; align-items: center; gap: 5px; color: var(--muted, #9898a0); font-size: 9px; }
.resource-state i { width: 6px; height: 6px; flex: none; border-radius: 50%; background: currentColor; }
.resource-state-connected { color: var(--mint, #30d158); }
.resource-state-connected i { box-shadow: 0 0 8px color-mix(in srgb, currentColor 45%, transparent); }
.resource-state-connecting { color: var(--warning, #ffd60a); }
.resource-state-error { color: var(--danger, #ff453a); }
.resource-recording { display: inline-flex; align-items: center; gap: 4px; color: var(--danger, #ff453a); font-size: 9px; }
.resource-recording i { width: 5px; height: 5px; border-radius: 50%; background: currentColor; }
.resource-empty { flex: 1; min-height: 210px; display: flex; flex-direction: column; align-items: center; justify-content: center; padding: 32px 24px; text-align: center; }
.resource-empty-icon { width: 48px; height: 48px; display: grid; place-items: center; margin-bottom: 14px; color: var(--resource-accent); border: 1px solid color-mix(in srgb, var(--resource-accent) 16%, transparent); border-radius: 15px; background: color-mix(in srgb, var(--resource-accent) 7%, transparent); }
.resource-empty strong { font-size: 13px; }
.resource-empty p { max-width: 205px; margin: 8px 0 0; color: var(--muted, #9898a0); font-size: 10px; line-height: 1.65; }
.resource-panel button:focus-visible { outline: 2px solid var(--resource-accent); outline-offset: 2px; }
@media (max-width: 1100px) { .resource-panel { width: 280px; flex-basis: 280px; } }
@media (prefers-reduced-motion: reduce) { .resource-card { transition: none; } }
`;

export function ResourcePanel({ sessions, activeId, onFocus, onCloseSession, onClose }: ResourcePanelProps) {
  const [now, setNow] = useState(() => Date.now());
  const online = sessions.filter((session) => session.state === 'connected').length;
  const recording = sessions.filter((session) => session.recording).length;

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const stats = [
    { label: '连接数', value: sessions.length, Icon: Link2, className: '' },
    { label: '在线数', value: online, Icon: Activity, className: 'resource-stat-online' },
    { label: '录制数', value: recording, Icon: Disc3, className: 'resource-stat-recording' },
  ];

  return (
    <aside className="resource-panel" aria-label="会话资源管理器">
      <style>{styles}</style>
      <header className="resource-header">
        <div className="resource-heading-icon"><MonitorUp size={18} strokeWidth={1.8} /></div>
        <div className="resource-heading"><span>LIVE RESOURCES</span><h2>资源管理器</h2></div>
        <button type="button" className="resource-close" onClick={onClose} aria-label="关闭资源管理器" title="关闭资源管理器"><X size={17} /></button>
      </header>

      <div className="resource-stats">
        {stats.map(({ label, value, Icon, className }) => (
          <div className={`resource-stat ${className}`} key={label}>
            <span className="resource-stat-label"><Icon size={11} aria-hidden="true" />{label}</span>
            <strong>{value}</strong>
          </div>
        ))}
      </div>

      <div className="resource-section-title"><span>终端会话</span><span>{online} / {sessions.length} 在线</span></div>

      {sessions.length === 0 ? (
        <div className="resource-empty">
          <div className="resource-empty-icon"><Radio size={23} strokeWidth={1.6} /></div>
          <strong>暂无终端会话</strong>
          <p>打开本地 Shell 或远程连接后，运行状态会显示在这里。</p>
        </div>
      ) : (
        <div className="resource-list">
          {sessions.map((item) => {
            const session = item as SessionDetails;
            const openedAt = openedTimestamp(session.openedAt);
            const address = addressOf(session);
            const active = activeId === session.id;
            const system = session.os || session.platform;
            const cardStyle = { '--system-icon-color': system ? undefined : 'currentColor' } as CSSProperties;
            return (
              <article className={`resource-card${active ? ' active' : ''}`} data-state={session.state} key={session.id}>
                <button
                  type="button"
                  className="resource-card-focus"
                  onClick={() => onFocus(session.id)}
                  aria-label={`切换到 ${session.name}`}
                  aria-current={active ? 'true' : undefined}
                >
                  <div className="resource-card-top">
                    <span className="resource-system" style={cardStyle}><SystemIcon os={system} protocol={session.protocol} size={18} /></span>
                    <div className="resource-card-identity">
                      <div className="resource-card-title"><strong title={session.name}>{session.name}</strong><span className="resource-protocol">{protocolLabels[session.protocol]}</span></div>
                      <span className="resource-address" title={address}>{address}</span>
                    </div>
                  </div>
                  <div className="resource-meta">
                    <div className="resource-meta-row" title={session.cwd ? `当前目录：${session.cwd}` : '当前目录尚未同步'}>
                      <Folder size={12} aria-hidden="true" /><span className="resource-meta-value">{session.cwd || '目录未同步'}</span>
                    </div>
                    <div className="resource-meta-row" title={openedAt ? `打开时间：${openedTimeLabel(openedAt)}` : '打开时间尚未同步'}>
                      <Clock3 size={12} aria-hidden="true" /><span>运行时长</span><time className="resource-runtime">{openedAt ? formatDuration(now - openedAt) : '—'}</time>
                    </div>
                  </div>
                  <div className="resource-card-footer">
                    <span className={`resource-state resource-state-${session.state}`}><i />{stateLabels[session.state]}</span>
                    {session.recording && <span className="resource-recording"><i />录制中</span>}
                  </div>
                </button>
                <button
                  type="button"
                  className="resource-card-close"
                  onClick={() => onCloseSession(session.id)}
                  aria-label={`关闭 ${session.name}`}
                  title={`关闭 ${session.name}`}
                ><X size={13} /></button>
              </article>
            );
          })}
        </div>
      )}
    </aside>
  );
}

export default ResourcePanel;
