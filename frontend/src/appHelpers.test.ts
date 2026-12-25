import { beforeEach, describe, expect, it, vi } from 'vitest';
import { collectGroupScope, collectGroupTargets, errorText, readCommands, sendBatchCommand, sortedSnapshot } from './appHelpers';
import type { Group, Profile, Snapshot } from './types';

const values = new Map<string, string>();

const profile = (id: string, name: string, order?: number): Profile => ({
  id, name, protocol: 'ssh', host: `${id}.example.com`, port: 22, username: 'root', order,
});

const group = (id: string, name: string, order: number, parentId?: string): Group => ({ id, name, order, parentId });

describe('app helpers', () => {
  beforeEach(() => {
    values.clear();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => { values.set(key, String(value)); },
      removeItem: (key: string) => { values.delete(key); },
    });
  });

  describe('errorText', () => {
    it('prefers the message of a thrown Error', () => {
      expect(errorText(new Error('连接被拒绝'))).toBe('连接被拒绝');
    });

    it('stringifies non-Error reasons exactly like String()', () => {
      expect(errorText('timeout')).toBe('timeout');
      expect(errorText(42)).toBe('42');
      expect(errorText(undefined)).toBe('undefined');
      expect(errorText(null)).toBe('null');
      expect(errorText({ code: 1 })).toBe('[object Object]');
    });

    it('keeps an empty Error message empty', () => {
      expect(errorText(new Error(''))).toBe('');
    });
  });

  describe('readCommands', () => {
    it('returns an empty list when nothing is stored', () => {
      expect(readCommands()).toEqual([]);
    });

    it('keeps only entries that have both id and command', () => {
      values.set('lucasterm.commands', JSON.stringify([
        { id: 'c1', name: 'df', command: 'df -h' },
        { id: '', name: 'x', command: 'ls' },
        { id: 'c2', name: 'no command' },
        { id: 'c3', name: 'uptime', command: 'uptime' },
        null,
      ]));
      expect(readCommands()).toEqual([
        { id: 'c1', name: 'df', command: 'df -h' },
        { id: 'c3', name: 'uptime', command: 'uptime' },
      ]);
    });

    it('returns an empty list for broken or non-array documents', () => {
      values.set('lucasterm.commands', '{ not json');
      expect(readCommands()).toEqual([]);
      values.set('lucasterm.commands', JSON.stringify({ id: 'c1', command: 'ls' }));
      expect(readCommands()).toEqual([]);
      values.set('lucasterm.commands', 'null');
      expect(readCommands()).toEqual([]);
    });

    it('survives an unavailable storage backend', () => {
      vi.stubGlobal('localStorage', {
        getItem: () => { throw new Error('denied'); },
      });
      expect(readCommands()).toEqual([]);
    });
  });

  describe('sortedSnapshot', () => {
    it('orders profiles by explicit order, then by zh-CN name, keeping input untouched', () => {
      const input: Snapshot = {
        profiles: [profile('p2', 'beta', 1), profile('p1', 'alpha'), profile('p3', 'gamma', 1), profile('p4', 'delta', 0)],
        groups: [],
        sessions: [],
      };
      const sorted = sortedSnapshot(input);
      expect(sorted.profiles.map((item) => item.id)).toEqual(['p1', 'p4', 'p2', 'p3']);
      expect(input.profiles.map((item) => item.id)).toEqual(['p2', 'p1', 'p3', 'p4']);
    });

    it('orders groups by order, then by name', () => {
      const sorted = sortedSnapshot({
        profiles: [],
        groups: [group('g3', '开发', 1), group('g1', '生产', 0), group('g2', '测试', 1)],
        sessions: [],
      });
      expect(sorted.groups.map((item) => item.id)).toEqual(['g1', 'g2', 'g3']);
    });

    it('passes sessions through by reference', () => {
      const sessions = [{ id: 's1', profileId: 'p1', name: 's1', protocol: 'ssh' as const, state: 'connected' as const, address: 'host:22' }];
      const sorted = sortedSnapshot({ profiles: [], groups: [], sessions });
      expect(sorted.sessions).toBe(sessions);
    });
  });

  describe('collectGroupScope', () => {
    const groups = [
      group('root', '生产', 0),
      group('child', '数据库', 0, 'root'),
      group('grandchild', '只读', 0, 'child'),
      group('sibling', '测试', 1, 'root'),
      group('other', '其他', 2),
    ];

    it('collects the root and every descendant, never unrelated groups', () => {
      expect([...collectGroupScope(groups, 'root')].sort()).toEqual(['child', 'grandchild', 'root', 'sibling']);
      expect([...collectGroupScope(groups, 'child')].sort()).toEqual(['child', 'grandchild']);
      expect([...collectGroupScope(groups, 'other')]).toEqual(['other']);
    });

    it('returns just the root when it does not exist', () => {
      expect([...collectGroupScope(groups, 'missing')]).toEqual(['missing']);
    });

    it('terminates on a parent cycle', () => {
      const cyclic = [group('a', 'A', 0, 'b'), group('b', 'B', 0, 'a')];
      expect([...collectGroupScope(cyclic, 'a')].sort()).toEqual(['a', 'b']);
    });
  });

  describe('collectGroupTargets', () => {
    it('keeps only profiles whose group is in scope', () => {
      const profiles = [
        { ...profile('p1', 'a'), groupId: 'root' },
        { ...profile('p2', 'b'), groupId: 'grandchild' },
        { ...profile('p3', 'c'), groupId: 'other' },
        { ...profile('p4', 'd'), groupId: '' },
        { ...profile('p5', 'e') },
      ];
      const ids = collectGroupScope([group('root', '生产', 0), group('child', '数据库', 0, 'root'), group('grandchild', '只读', 0, 'child')], 'root');
      expect(collectGroupTargets(profiles, ids).map((item) => item.id)).toEqual(['p1', 'p2']);
    });
  });

  describe('sendBatchCommand', () => {
    const guard = { enabled: true, rules: 'rm\nmv' };

    it('throws before writing anything when the command is blocked', async () => {
      const writes: Array<[string, string]> = [];
      const write = async (id: string, data: string) => { writes.push([id, data]); };
      await expect(sendBatchCommand('rm -rf /data', ['s1', 's2'], guard, write)).rejects.toThrow('高风险命令已拦截');
      expect(writes).toEqual([]);
    });

    it('checks every segment of a compound command', async () => {
      const write = vi.fn(async () => undefined);
      await expect(sendBatchCommand('cd /tmp && rm -rf x', ['s1'], guard, write)).rejects.toThrow('高风险命令已拦截');
      expect(write).not.toHaveBeenCalled();
    });

    it('writes the command with a carriage return to every session when allowed', async () => {
      const writes: Array<[string, string]> = [];
      const write = async (id: string, data: string) => { writes.push([id, data]); };
      await sendBatchCommand('uptime', ['s1', 's2'], guard, write);
      expect(writes).toEqual([['s1', 'uptime\r'], ['s2', 'uptime\r']]);
    });

    it('sends without filtering when the guard is disabled', async () => {
      const writes: Array<[string, string]> = [];
      const write = async (id: string, data: string) => { writes.push([id, data]); };
      await sendBatchCommand('rm file', ['s1'], { enabled: false, rules: 'rm' }, write);
      expect(writes).toEqual([['s1', 'rm file\r']]);
    });

    it('propagates write failures so the dialog stays open', async () => {
      const write = async () => { throw new Error('会话已断开'); };
      await expect(sendBatchCommand('uptime', ['s1'], guard, write)).rejects.toThrow('会话已断开');
    });
  });
});
