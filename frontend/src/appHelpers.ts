import type { Group, Profile, SavedCommand, Snapshot } from './types';
import { readStored } from './storage';
import { findHighRiskCommand } from './terminalInputGuard';

/** Turns any thrown value into a single-line user-facing message. */
export const errorText = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);

/** Reads the saved-command list from localStorage, dropping malformed entries. */
export function readCommands(): SavedCommand[] {
  try {
    const value = JSON.parse(readStored('commands') || '[]');
    return Array.isArray(value) ? value.filter((item) => item && item.id && item.command) : [];
  } catch {
    return [];
  }
}

/** Orders profiles and groups for display; sessions keep their backend order and identity. */
export function sortedSnapshot(snapshot: Snapshot): Snapshot {
  return {
    profiles: [...snapshot.profiles].sort((a, b) => (a.order || 0) - (b.order || 0) || a.name.localeCompare(b.name, 'zh-CN')),
    groups: [...snapshot.groups].sort((a, b) => a.order - b.order || a.name.localeCompare(b.name, 'zh-CN')),
    sessions: snapshot.sessions,
  };
}

/** Collects a group together with every descendant group id. */
export function collectGroupScope(groups: Group[], rootId: string): Set<string> {
  const groupIds = new Set([rootId]);
  let changed = true;
  while (changed) {
    changed = false;
    groups.forEach((item) => {
      if (item.parentId && groupIds.has(item.parentId) && !groupIds.has(item.id)) { groupIds.add(item.id); changed = true; }
    });
  }
  return groupIds;
}

/** Profiles that belong to any of the given group ids (ungrouped profiles are excluded). */
export function collectGroupTargets(profiles: Profile[], groupIds: Set<string>): Profile[] {
  return profiles.filter((profile) => profile.groupId && groupIds.has(profile.groupId));
}

/**
 * Sends one command to every selected session. A blocked high-risk command
 * throws before anything is written, so callers neither save nor close their
 * dialog; the thrown message is safe to show to the user.
 */
export async function sendBatchCommand(
  command: string,
  ids: string[],
  guard: { enabled: boolean; rules: string },
  write: (id: string, data: string) => Promise<void>,
): Promise<void> {
  if (guard.enabled && findHighRiskCommand(command, guard.rules)) {
    throw new Error('高风险命令已拦截，未发送到任何会话。可修改命令或在偏好设置中调整规则。');
  }
  await Promise.all(ids.map((id) => write(id, `${command}\r`)));
}
