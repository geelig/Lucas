export type Protocol = 'local' | 'ssh' | 'telnet' | 'serial' | 'ftp';
export type SessionState = 'connecting' | 'connected' | 'disconnected' | 'error' | 'closed';
export type ThemeName = 'midnight' | 'graphite' | 'daylight';

export interface Profile {
  id: string;
  name: string;
  protocol: Protocol;
  host: string;
  port: number;
  username: string;
  password?: string;
  auth?: 'password' | 'key' | 'agent' | 'interactive';
  privateKeyPath?: string;
  passphrase?: string;
  jumpProfileId?: string;
  serialPort?: string;
  baudRate?: number;
  dataBits?: number;
  stopBits?: number;
  parity?: 'none' | 'odd' | 'even';
  flowControl?: 'none' | 'hardware' | 'software';
  groupId?: string;
  description?: string;
  color?: string;
  order?: number;
  createdAt?: string;
  updatedAt?: string;
}

export interface Group {
  id: string;
  name: string;
  parentId?: string;
  order: number;
}

export interface Session {
  id: string;
  profileId: string;
  name: string;
  protocol: Protocol;
  state: SessionState;
  message?: string;
  recording?: boolean;
  cwd?: string;
  exitCode?: number;
}

export interface FileEntry {
  name: string;
  path: string;
  isDir: boolean;
  size: number;
  modified?: string;
  permissions?: string;
}

export interface Transfer {
  id: string;
  sessionId?: string;
  name: string;
  direction?: 'upload' | 'download';
  transferred: number;
  total: number;
  state: 'running' | 'done' | 'error' | 'cancelled';
  error?: string;
}

export interface Snapshot {
  profiles: Profile[];
  groups: Group[];
  groupOrder?: string[];
  sessions: Session[];
}

export interface WorkTab {
  id: string;
  sessionIds: string[];
  activeSessionId: string;
  split: 'horizontal' | 'vertical';
}

export interface Preferences {
  theme: ThemeName;
  fontFamily: string;
  fontSize: number;
  filePanelDock: 'right' | 'bottom';
  filePanelOpen: boolean;
  sidebarOpen: boolean;
}

export interface SavedCommand {
  id: string;
  name: string;
  command: string;
}

export interface HostKeyRequest {
  sessionId: string;
  host: string;
  fingerprint: string;
  changed?: boolean;
}

export interface PromptRequest {
  id: string;
  sessionId?: string;
  title?: string;
  message: string;
  kind?: 'text' | 'password' | 'confirm' | 'hostkey';
  fingerprint?: string;
  changed?: boolean;
}
