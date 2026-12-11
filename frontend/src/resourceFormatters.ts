import type { Protocol, Session, SessionState } from './types';

export interface ProcessInfo {
  pid: number;
  user: string;
  cpu: number;
  memory: number;
  command: string;
}

export interface ResourceMetrics {
  user: string;
  ip: string;
  privateIps?: string[];
  publicIp?: string;
  cpuPercent: number;
  memoryPercent: number;
  memoryUsed: number;
  memoryTotal: number;
  rxPerSecond: number;
  txPerSecond: number;
  processes: ProcessInfo[];
}

// These fields are supplied by newer backends without changing the current Session contract.
export type SessionDetails = Session & {
  address?: string;
  host?: string;
  port?: number;
  username?: string;
  serialPort?: string;
  openedAt?: string | number;
  os?: string;
  platform?: string;
};

export const protocolLabels: Record<Protocol, string> = {
  local: 'LOCAL',
  ssh: 'SSH',
  telnet: 'TELNET',
  serial: 'SERIAL',
  ftp: 'FTP',
};

export const stateLabels: Record<SessionState, string> = {
  connecting: '连接中',
  connected: '在线',
  disconnected: '已断开',
  error: '连接异常',
  closed: '已关闭',
};

export function addressOf(session: SessionDetails) {
  if (session.address?.trim()) return session.address;
  if (session.protocol === 'local') return session.host || '本机';
  if (session.protocol === 'serial') return session.serialPort || '串口设备';
  if (!session.host) return '地址未同步';
  return `${session.username ? `${session.username}@` : ''}${session.host}${session.port ? `:${session.port}` : ''}`;
}

export function openedTimestamp(value: SessionDetails['openedAt']) {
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

export function processDisplayName(command: string) {
  const executable = command.trim().split(/\s+/)[0] || command;
  return executable.split('/').pop() || executable;
}

export function formatDuration(milliseconds: number) {
  const totalSeconds = Math.max(0, Math.floor(milliseconds / 1000));
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const time = [hours, minutes, seconds].map((part) => String(part).padStart(2, '0')).join(':');
  return days ? `${days}天 ${time}` : time;
}

export function openedTimeLabel(timestamp: number) {
  return new Date(timestamp).toLocaleString('zh-CN', { hour12: false });
}

export function formatPercent(value: number) {
  return `${Math.max(0, value).toFixed(1)}%`;
}

export function isPrivateAddress(ip?: string) {
  if (!ip) return false;
  return /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|127\.|169\.254\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(ip);
}

export function formatBytes(value: number) {
  if (!Number.isFinite(value)) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let size = Math.max(0, value);
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit += 1;
  }
  const digits = unit === 0 || size >= 100 ? 0 : size >= 10 ? 1 : 2;
  return `${size.toFixed(digits)} ${units[unit]}`;
}

export type UsageLevel = 'ok' | 'warn' | 'danger';

export function usageLevel(value: number, warnAt: number, dangerAt: number): UsageLevel {
  if (value >= dangerAt) return 'danger';
  if (value >= warnAt) return 'warn';
  return 'ok';
}

export function resourceAlerts(metrics: ResourceMetrics, cpuWarn: number, memoryWarn: number): string[] {
  const alerts: string[] = [];
  if (metrics.cpuPercent >= cpuWarn) alerts.push(`CPU 使用率 ${formatPercent(metrics.cpuPercent)}，超过预警阈值 ${cpuWarn}%`);
  if (metrics.memoryPercent >= memoryWarn) alerts.push(`内存使用率 ${formatPercent(metrics.memoryPercent)}，超过预警阈值 ${memoryWarn}%`);
  return alerts;
}
