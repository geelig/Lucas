import { useState } from 'react';
import { ArrowRight, Cable, ChevronRight, Clock3, Folder, HardDrive, Network, Plus, TerminalSquare } from 'lucide-react';
import type { Profile, Protocol } from '../types';
import { profileDisplayName, protocolInfo } from '../utils';
import { ConnectionAddress } from './ConnectionAddress';
import { SystemIcon } from './SystemIcon';
import { SessionActivationTracker } from '../sessionActivation';

const icons = { local: TerminalSquare, ssh: HardDrive, telnet: Network, serial: Cable, ftp: Folder };

export function Welcome({ profiles, onNew, onOpen }: { profiles: Profile[]; onNew: (protocol: Protocol) => void; onOpen: (profile: Profile) => void }) {
  const [activation] = useState(() => new SessionActivationTracker());
  const openRecentWithKeyboard = (event: React.KeyboardEvent<HTMLButtonElement>, profile: Profile) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    event.stopPropagation();
    activation.openByKeyboard();
    onOpen(profile);
  };
  return <div className="welcome-scroll windterm-welcome">
    <header className="windterm-welcome-header">
      <div><TerminalSquare size={20} /><strong>LucasTerm</strong><span>终端与远程文件工作区</span></div>
      <button className="button primary" onClick={() => onNew('ssh')}><Plus size={15} />新建 SSH 连接</button>
    </header>
    <main>
      <section className="windterm-quick-section">
        <div className="windterm-section-title"><span>新建会话</span><small>选择协议开始工作</small></div>
        <div className="windterm-protocol-list">{(Object.keys(protocolInfo) as Protocol[]).map((protocol) => {
          const Icon = icons[protocol]; const info = protocolInfo[protocol];
          return <button key={protocol} onClick={() => onNew(protocol)}><Icon size={16} /><span><strong>{info.label}</strong><small>{info.description}</small></span><ArrowRight size={14} /></button>;
        })}</div>
      </section>
      <section className="windterm-quick-section windterm-recent-section">
        <div className="windterm-section-title"><span>最近连接</span><small>{profiles.length ? `${profiles.length} 个可用连接` : '尚无保存的连接'}</small></div>
        {profiles.length ? <div className="windterm-recent-list">{profiles.slice(0, 8).map((profile) => <button key={profile.id} title={`双击连接 ${profile.name}；按 Enter 连接`} onClick={() => { if (activation.click(profile.id) === 'open') onOpen(profile); }} onKeyDown={(event) => openRecentWithKeyboard(event, profile)}>
          <span className="protocol-gem" style={{ '--profile-color': profile.color || protocolInfo[profile.protocol].color } as React.CSSProperties}><SystemIcon os={profile.os} protocol={profile.protocol} size={15} /></span>
          <span><strong>{profileDisplayName(profile)}</strong><ConnectionAddress profile={profile} /></span><Clock3 size={12} /><ChevronRight size={14} />
        </button>)}</div> : <div className="windterm-empty"><TerminalSquare size={22} /><span>新建连接后，可从这里快速恢复会话。</span></div>}
      </section>
    </main>
    <footer className="welcome-footer"><span>LucasTerm</span><p>本地优先 · SSH / SFTP / FTP / Telnet / Serial</p><div><kbd>⌘</kbd><kbd>K</kbd><span>快捷操作</span></div></footer>
  </div>;
}
