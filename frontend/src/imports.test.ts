import { beforeEach, describe, expect, it, vi } from 'vitest';
import { importData, importLegacy, importSSH } from './imports';
import { backend } from './backend';
import type { Group, Profile } from './types';

const store = vi.hoisted(() => ({
  profiles: [] as Profile[],
  groups: [] as Group[],
  imported: [] as string[],
  local: new Map<string, string>(),
}));

vi.mock('./backend', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./backend')>();
  return {
    ...actual,
    backend: {
      ...actual.backend,
      saveProfile: vi.fn(async (profile: Profile) => { store.profiles.push(profile); }),
      saveGroup: vi.fn(async (group: Group) => { store.groups.push(group); }),
      importData: vi.fn(async (data: string) => { store.imported.push(data); }),
    },
  };
});

const context = () => ({
  notify: vi.fn(),
  loadState: vi.fn(async () => undefined),
  applySavedCommands: vi.fn(),
});

beforeEach(() => {
  store.profiles.length = 0;
  store.groups.length = 0;
  store.imported.length = 0;
  store.local.clear();
  vi.clearAllMocks();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.local.get(key) ?? null,
    setItem: (key: string, value: string) => { store.local.set(key, String(value)); },
    removeItem: (key: string) => { store.local.delete(key); },
  });
  vi.stubGlobal('window', { dispatchEvent: () => true });
});

describe('importSSH', () => {
  it('builds one profile per Host with shared HostName/User/Port/IdentityFile', async () => {
    const ctx = context();
    await importSSH([
      '# personal servers',
      'Host alpha',
      '  HostName 10.0.0.1',
      '  User root',
      '  Port 2222',
      '  IdentityFile ~/.ssh/id_alpha',
      '',
      'Host beta gamma',
      '  User deploy',
    ].join('\n'), ctx);

    expect(store.profiles.map((profile) => ({
      name: profile.name, host: profile.host, user: profile.username, port: profile.port, auth: profile.auth, key: profile.privateKeyPath,
    }))).toEqual([
      { name: 'alpha', host: '10.0.0.1', user: 'root', port: 2222, auth: 'key', key: '~/.ssh/id_alpha' },
      { name: 'beta', host: 'beta', user: 'deploy', port: 22, auth: 'password', key: '' },
      { name: 'gamma', host: 'gamma', user: 'deploy', port: 22, auth: 'password', key: '' },
    ]);
    expect(ctx.loadState).toHaveBeenCalledTimes(1);
    expect(ctx.notify).toHaveBeenCalledWith('已导入 3 个 SSH 连接', 'success');
  });

  it('strips quotes, skips wildcard hosts and falls back to port 22', async () => {
    const ctx = context();
    await importSSH('Host "quoted"\n  HostName "10.0.0.9"\n  Port not-a-number\nHost web-?\nHost *\n', ctx);

    expect(store.profiles).toHaveLength(1);
    expect(store.profiles[0]).toMatchObject({ name: 'quoted', host: '10.0.0.9', port: 22 });
    expect(ctx.notify).toHaveBeenCalledWith('已导入 1 个 SSH 连接', 'success');
  });

  it('rejects a config without any usable Host', async () => {
    const ctx = context();
    await expect(importSSH('# only comments\nHost *\n', ctx)).rejects.toThrow('SSH 配置中没有可导入的 Host');
    expect(backend.saveProfile).not.toHaveBeenCalled();
    expect(ctx.loadState).not.toHaveBeenCalled();
  });

  it('finishes every profile write before reloading state and notifying', async () => {
    const ctx = context();
    await importSSH('Host a\n  HostName 10.0.0.1\nHost b\n  HostName 10.0.0.2\nHost c\n  HostName 10.0.0.3\n', ctx);

    const writes = vi.mocked(backend.saveProfile).mock.invocationCallOrder;
    const reload = ctx.loadState.mock.invocationCallOrder[0];
    const notice = ctx.notify.mock.invocationCallOrder[0];
    expect(writes).toHaveLength(3);
    expect(Math.max(...writes)).toBeLessThan(reload);
    expect(reload).toBeLessThan(notice);
  });

  it('stops without reloading or notifying when a profile write fails', async () => {
    const ctx = context();
    vi.mocked(backend.saveProfile).mockRejectedValueOnce(new Error('写库失败'));

    await expect(importSSH('Host a\nHost b\n', ctx)).rejects.toThrow('写库失败');
    expect(backend.saveProfile).toHaveBeenCalledTimes(1);
    expect(store.profiles).toHaveLength(0);
    expect(ctx.loadState).not.toHaveBeenCalled();
    expect(ctx.notify).not.toHaveBeenCalled();
  });
});

describe('importLegacy', () => {
  it('rewrites group ids and remaps parent and profile references', async () => {
    const ctx = context();
    await importLegacy(JSON.stringify({
      groups: [
        { id: 'old-parent', name: '生产', order: 0 },
        { id: 'old-child', name: '数据库', order: 1, parentId: 'old-parent' },
      ],
      profiles: [
        { id: 'old-profile', name: 'db-1', protocol: 'ssh', host: '10.0.0.2', groupId: 'old-child' },
        { id: 'p2', name: 'ftp', protocol: 'ftp', host: '10.0.0.3' },
      ],
    }), ctx);

    expect(store.groups).toHaveLength(2);
    const parent = store.groups[0];
    const child = store.groups[1];
    expect(parent.id).not.toBe('old-parent');
    expect(parent.parentId).toBe('');
    expect(child.parentId).toBe(parent.id);

    expect(store.profiles).toHaveLength(2);
    expect(store.profiles[0].id).not.toBe('old-profile');
    expect(store.profiles[0].groupId).toBe(child.id);
    expect(store.profiles[1]).toMatchObject({ name: 'ftp', protocol: 'ftp', port: 21, groupId: '' });
    expect(ctx.notify).toHaveBeenCalledWith('已导入 2 个连接、2 个分组', 'success');
  });

  it('accepts a bare array without groups', async () => {
    const ctx = context();
    await importLegacy(JSON.stringify([{ name: 'single', protocol: 'telnet', host: '10.0.0.4' }]), ctx);

    expect(store.groups).toHaveLength(0);
    expect(store.profiles[0]).toMatchObject({ name: 'single', protocol: 'telnet', port: 23 });
    expect(ctx.notify).toHaveBeenCalledWith('已导入 1 个连接', 'success');
  });

  it('keeps explicit FTP and Telnet ports unchanged', async () => {
    await importLegacy(JSON.stringify([
      { name: 'ftp-custom', protocol: 'ftp', host: '10.0.0.5', port: 2121 },
      { name: 'telnet-custom', protocol: 'telnet', host: '10.0.0.6', port: 2323 },
    ]), context());

    expect(store.profiles.map((profile) => profile.port)).toEqual([2121, 2323]);
  });

  it('rejects documents without a profile list', async () => {
    const ctx = context();
    await expect(importLegacy(JSON.stringify({ groups: [] }), ctx)).rejects.toThrow('没有找到连接配置');
    expect(ctx.loadState).not.toHaveBeenCalled();
  });

  it('writes every group before any profile, then reloads state and notifies', async () => {
    const ctx = context();
    await importLegacy(JSON.stringify({
      groups: [{ id: 'g1', name: '生产', order: 0 }, { id: 'g2', name: '测试', order: 1 }],
      profiles: [{ name: 'db-1', protocol: 'ssh', host: '10.0.0.2' }, { name: 'db-2', protocol: 'ssh', host: '10.0.0.3' }],
    }), ctx);

    const groupWrites = vi.mocked(backend.saveGroup).mock.invocationCallOrder;
    const profileWrites = vi.mocked(backend.saveProfile).mock.invocationCallOrder;
    const reload = ctx.loadState.mock.invocationCallOrder[0];
    const notice = ctx.notify.mock.invocationCallOrder[0];
    expect(groupWrites).toHaveLength(2);
    expect(Math.max(...groupWrites)).toBeLessThan(Math.min(...profileWrites));
    expect(Math.max(...profileWrites)).toBeLessThan(reload);
    expect(reload).toBeLessThan(notice);
  });

  it('keeps saved groups but skips reload and notify when a profile write fails', async () => {
    const ctx = context();
    vi.mocked(backend.saveProfile).mockRejectedValueOnce(new Error('写库失败'));

    await expect(importLegacy(JSON.stringify({
      groups: [{ id: 'g1', name: '生产', order: 0 }, { id: 'g2', name: '测试', order: 1 }],
      profiles: [{ name: 'db-1', protocol: 'ssh', host: '10.0.0.2' }],
    }), ctx)).rejects.toThrow('写库失败');

    expect(backend.saveGroup).toHaveBeenCalledTimes(2);
    expect(store.groups).toHaveLength(2);
    expect(store.profiles).toHaveLength(0);
    expect(ctx.loadState).not.toHaveBeenCalled();
    expect(ctx.notify).not.toHaveBeenCalled();
  });
});

describe('importData', () => {
  it('rejects blank input', async () => {
    await expect(importData('   \n', 'auto', context())).rejects.toThrow('导入内容为空');
  });

  it('auto-detects an OpenSSH config', async () => {
    const ctx = context();
    await importData('Host router\n  HostName 10.0.0.5\n', 'auto', ctx);
    expect(store.profiles[0]).toMatchObject({ name: 'router', host: '10.0.0.5' });
    expect(store.imported).toHaveLength(0);
  });

  it('auto-detects a legacy JSON array and forwards explicit formats untouched', async () => {
    const legacy = context();
    await importData('[{"name":"legacy-box","protocol":"ssh","host":"10.0.0.6"}]', 'auto', legacy);
    expect(store.profiles[0]).toMatchObject({ name: 'legacy-box' });

    store.profiles.length = 0;
    const explicit = context();
    await importData('Host pinned\n', 'ssh', explicit);
    expect(store.profiles[0]).toMatchObject({ name: 'pinned' });
  });

  it('routes LucasTerm documents through the backend and refreshes local commands', async () => {
    const ctx = context();
    const document = {
      version: 3,
      profiles: [],
      history: [{ id: 'h1', command: 'df -h', time: 1700000000000, sessionName: 'ops' }],
      savedCommands: [{ id: 'c1', name: '磁盘', command: 'df -h' }],
    };

    await importData(JSON.stringify(document), 'lucas', ctx);

    expect(store.imported).toEqual([JSON.stringify(document)]);
    expect(store.local.get('lucasterm.history')).toContain('df -h');
    expect(ctx.applySavedCommands).toHaveBeenCalledWith([{ id: 'c1', name: '磁盘', command: 'df -h' }]);
    expect(ctx.loadState).toHaveBeenCalledTimes(1);
    expect(ctx.notify).toHaveBeenCalledWith('LucasTerm 配置导入完成；新增 1 条历史、1 条常用命令', 'success');
  });

  it('reports zero local additions when the document has no browser data', async () => {
    const ctx = context();
    await importData('{"version":3,"profiles":[]}', 'auto', ctx);
    expect(ctx.applySavedCommands).toHaveBeenCalledWith([]);
    expect(ctx.notify).toHaveBeenCalledWith('LucasTerm 配置导入完成；新增 0 条历史、0 条常用命令', 'success');
  });

  it('imports the backend document, then local data, then reloads and notifies', async () => {
    const ctx = context();
    const document = JSON.stringify({
      version: 3,
      profiles: [],
      savedCommands: [{ id: 'c1', name: '磁盘', command: 'df -h' }],
    });
    await importData(document, 'lucas', ctx);

    const backendCall = vi.mocked(backend.importData).mock.invocationCallOrder[0];
    const localImport = ctx.applySavedCommands.mock.invocationCallOrder[0];
    const reload = ctx.loadState.mock.invocationCallOrder[0];
    const notice = ctx.notify.mock.invocationCallOrder[0];
    expect(backendCall).toBeLessThan(localImport);
    expect(localImport).toBeLessThan(reload);
    expect(reload).toBeLessThan(notice);
  });
});
