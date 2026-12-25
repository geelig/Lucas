import type { Profile, Protocol } from '../types';
import { LucasTermLogo } from './LucasTermLogo';

export function Welcome({ onNew }: { profiles: Profile[]; onNew: (protocol: Protocol) => void; onOpen: (profile: Profile) => void }) {
  return <div className="welcome-scroll windterm-welcome windterm-empty-workspace">
    <div className="windterm-empty-session">
      <LucasTermLogo size={64} />
      <h2>LucasTerm</h2>
      <p>按 <kbd>⌘N</kbd> 新建会话，或从会话面板中选择一个。</p>
      <button className="button primary" onClick={() => onNew('ssh')}>新建会话</button>
    </div>
  </div>;
}
