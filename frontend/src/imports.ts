import { backend, normalizeGroup, normalizeProfile } from './backend';
import { importLocalData } from './dataExchange';
import type { Group, Profile, SavedCommand } from './types';
import { defaultPort, uid } from './utils';
import { readCommands } from './appHelpers';

/** React-bound collaborators supplied by App; everything else lives in this module. */
export interface ImportContext {
  notify: (message: string, tone?: 'success' | 'error' | 'info') => void;
  loadState: () => Promise<unknown>;
  applySavedCommands: (commands: SavedCommand[]) => void;
}

export async function importSSH(data: string, context: ImportContext) {
  const profiles: Profile[] = [];
  let current: Profile[] = [];
  for (const line of data.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const match = trimmed.match(/^(\S+)\s+(.+)$/);
    if (!match) continue;
    const [, rawKey, rawValue] = match;
    const key = rawKey.toLowerCase();
    const value = rawValue.replace(/^['"]|['"]$/g, '');
    if (key === 'host') {
      current = value.split(/\s+/).filter((name) => name && !/[?!*]/.test(name)).map((name) => normalizeProfile({
        id: uid(), name, host: name, protocol: 'ssh', port: 22, auth: 'password',
      }));
      profiles.push(...current);
    } else if (key === 'hostname') current.forEach((profile) => { profile.host = value; });
    else if (key === 'user') current.forEach((profile) => { profile.username = value; });
    else if (key === 'port') current.forEach((profile) => { profile.port = Number(value) || 22; });
    else if (key === 'identityfile') current.forEach((profile) => { profile.auth = 'key'; profile.privateKeyPath = value; });
  }
  if (!profiles.length) throw new Error('SSH 配置中没有可导入的 Host');
  for (const profile of profiles) await backend.saveProfile(profile);
  await context.loadState();
  context.notify(`已导入 ${profiles.length} 个 SSH 连接`, 'success');
}

export async function importLegacy(data: string, context: ImportContext) {
  const parsed = JSON.parse(data);
  const values = Array.isArray(parsed) ? parsed : parsed.profiles;
  if (!Array.isArray(values)) throw new Error('没有找到连接配置');
  const rawGroups = !Array.isArray(parsed) && Array.isArray(parsed.groups) ? parsed.groups : [];
  const groupIds = new Map<string, string>();
  const groups = rawGroups.map((value: unknown) => {
    const group: Group = normalizeGroup(value);
    const id = uid();
    if (group.id) groupIds.set(group.id, id);
    return { ...group, id };
  });
  for (const group of groups) {
    await backend.saveGroup({ ...group, parentId: group.parentId ? groupIds.get(group.parentId) || '' : '' });
  }
  for (const value of values) {
    const profile = normalizeProfile(value);
    await backend.saveProfile({
      ...profile,
      id: uid(),
      port: Number(profile.port || defaultPort(profile.protocol)),
      groupId: profile.groupId ? groupIds.get(profile.groupId) || '' : '',
    });
  }
  await context.loadState();
  context.notify(`已导入 ${values.length} 个连接${groups.length ? `、${groups.length} 个分组` : ''}`, 'success');
}

export async function importData(data: string, format: string, context: ImportContext) {
  const trimmed = data.trim();
  if (!trimmed) throw new Error('导入内容为空');
  const detected = format === 'auto'
    ? /^\s*Host\s+\S+/im.test(trimmed) ? 'ssh' : trimmed.startsWith('[') ? 'legacy' : 'lucas'
    : format;
  if (detected === 'ssh') { await importSSH(trimmed, context); return; }
  if (detected === 'legacy') { await importLegacy(trimmed, context); return; }
  await backend.importData(trimmed);
  const local = importLocalData(trimmed);
  context.applySavedCommands(readCommands());
  await context.loadState();
  context.notify(`LucasTerm 配置导入完成；新增 ${local.history} 条历史、${local.savedCommands} 条常用命令`, 'success');
}
