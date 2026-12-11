import type { Group, Profile, Protocol } from './types';

export type ProfileEditor = { profile?: Profile; protocol?: Protocol; groupId?: string };
export type GroupEditor = { group?: Group; parentId?: string };
export type DeleteRequest = { kind: 'profile' | 'group'; id: string; name: string };
export type OSDetectionState = { groupId: string; groupName: string; current: string; done: number; failed: number; total: number; cancelling: boolean };
