import type { Group } from './types';

/** Replaces sibling slots while preserving every unrelated group in place. */
export function mergeSiblingGroupOrder(groups: Group[], parentId: string, orderedSiblingIds: string[]): string[] {
  let index = 0;
  return [...groups]
    .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name, 'zh-CN'))
    .map((group) => (group.parentId || '') === parentId ? orderedSiblingIds[index++] : group.id);
}
