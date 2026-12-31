import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Preferences, Profile, Session, WorkTab } from '../types';

describe('workspace toolbar', () => {
  it('keeps split and search while removing redundant command, file and overflow buttons', async () => {
    vi.stubGlobal('self', globalThis);
    const { Workspace } = await import('./Workspace');
    const tab: WorkTab = { id: 't1', sessionIds: ['s1'], activeSessionId: 's1', split: 'vertical' };
    const profile: Profile = { id: 'p1', name: '备份服务器-192.168.30.35-renew', protocol: 'ssh', host: '192.168.30.35', port: 22355, username: 'renew' };
    const session: Session = { id: 's1', profileId: 'p1', name: profile.name, protocol: 'ssh', state: 'connected', address: '192.168.30.35:22355' };
    const html = renderToStaticMarkup(<Workspace
      tabs={[tab]} activeTabId={tab.id} sessions={[session]} profiles={[profile]}
      preferences={{ commandPanelOpen: false } as Preferences}
      onTab={() => undefined} onCloseTab={() => undefined} onCloseOthers={() => undefined} onCloseAll={() => undefined}
      onNew={() => undefined} onOpen={() => undefined} onNewProtocol={() => undefined} onReconnect={() => undefined} onSplit={() => undefined}
      onClone={() => undefined}
      onActiveSession={() => undefined} onCloseSession={() => undefined}
      savedCommands={[]} onSavedCommandsChange={() => undefined} onSendCommand={async () => true} onPreferencesChange={() => undefined}
    />);
    expect(html).toContain('向右分屏');
    expect(html).toContain('在终端中查找');
    expect(html).not.toContain('发送命令 (⌘Enter)');
    expect(html).not.toContain('显示或隐藏文件面板');
    expect(html).not.toContain('更多操作');
    expect(html).toContain('>备份服务器</strong>');
    expect(html).not.toContain('pane-caption');
    expect(html).not.toContain('command-dock');
    expect(html).toContain('展开常用命令');
    expect(html).toContain('command-strip collapsed');
    expect(html).not.toContain('commands-toggle');
  });

  it('keeps a per-pane caption only when the tab is split', async () => {
    vi.stubGlobal('self', globalThis);
    const { Workspace } = await import('./Workspace');
    const tab: WorkTab = { id: 't1', sessionIds: ['s1', 's2'], activeSessionId: 's1', split: 'vertical' };
    const profile: Profile = { id: 'p1', name: '备份服务器-192.168.30.35-renew', protocol: 'ssh', host: '192.168.30.35', port: 22355, username: 'renew' };
    const sessions: Session[] = [
      { id: 's1', profileId: 'p1', name: profile.name, protocol: 'ssh', state: 'connected', address: '192.168.30.35:22355' },
      { id: 's2', profileId: 'p1', name: profile.name, protocol: 'ssh', state: 'connected', address: '192.168.30.35:22355' },
    ];
    const html = renderToStaticMarkup(<Workspace
      tabs={[tab]} activeTabId={tab.id} sessions={sessions} profiles={[profile]}
      preferences={{ commandPanelOpen: false } as Preferences}
      onTab={() => undefined} onCloseTab={() => undefined} onCloseOthers={() => undefined} onCloseAll={() => undefined}
      onNew={() => undefined} onOpen={() => undefined} onNewProtocol={() => undefined} onReconnect={() => undefined} onSplit={() => undefined}
      onClone={() => undefined}
      onActiveSession={() => undefined} onCloseSession={() => undefined}
      savedCommands={[]} onSavedCommandsChange={() => undefined} onSendCommand={async () => true} onPreferencesChange={() => undefined}
    />);
    expect(html).toContain('pane-caption');
    expect(html).toContain('title="备份服务器-192.168.30.35-renew">备份服务器</span>');
    expect(html).toContain('关闭窗格');
  });

  it('renders the saved-command strip below the terminal when the panel is open', async () => {
    vi.stubGlobal('self', globalThis);
    const { Workspace } = await import('./Workspace');
    const tab: WorkTab = { id: 't1', sessionIds: ['s1'], activeSessionId: 's1', split: 'vertical' };
    const profile: Profile = { id: 'p1', name: '备份服务器-192.168.30.35-renew', protocol: 'ssh', host: '192.168.30.35', port: 22355, username: 'renew' };
    const session: Session = { id: 's1', profileId: 'p1', name: profile.name, protocol: 'ssh', state: 'connected', address: '192.168.30.35:22355' };
    const html = renderToStaticMarkup(<Workspace
      tabs={[tab]} activeTabId={tab.id} sessions={[session]} profiles={[profile]}
      preferences={{ commandPanelOpen: true } as Preferences}
      onTab={() => undefined} onCloseTab={() => undefined} onCloseOthers={() => undefined} onCloseAll={() => undefined}
      onNew={() => undefined} onOpen={() => undefined} onNewProtocol={() => undefined} onReconnect={() => undefined} onSplit={() => undefined}
      onClone={() => undefined}
      onActiveSession={() => undefined} onCloseSession={() => undefined}
      savedCommands={[{ id: 'c1', name: 'df -hT', command: 'df -hT' }]} onSavedCommandsChange={() => undefined} onSendCommand={async () => true} onPreferencesChange={() => undefined}
    />);
    expect(html).toContain('command-strip');
    expect(html).toContain('df -hT');
    expect(html).toContain('收起常用命令');
    expect(html).not.toContain('command-chip-delete');
    expect(html).not.toContain('commands-toggle');
    expect(html.indexOf('command-strip')).toBeGreaterThan(html.indexOf('terminal-stage'));
    expect(html).not.toContain('workspace-status');
  });

  it('keeps a collapsed strip with an expand arrow when the panel is closed', async () => {
    vi.stubGlobal('self', globalThis);
    const { Workspace } = await import('./Workspace');
    const tab: WorkTab = { id: 't1', sessionIds: ['s1'], activeSessionId: 's1', split: 'vertical' };
    const profile: Profile = { id: 'p1', name: '备份服务器-192.168.30.35-renew', protocol: 'ssh', host: '192.168.30.35', port: 22355, username: 'renew' };
    const session: Session = { id: 's1', profileId: 'p1', name: profile.name, protocol: 'ssh', state: 'connected', address: '192.168.30.35:22355' };
    const html = renderToStaticMarkup(<Workspace
      tabs={[tab]} activeTabId={tab.id} sessions={[session]} profiles={[profile]}
      preferences={{ commandPanelOpen: false } as Preferences}
      onTab={() => undefined} onCloseTab={() => undefined} onCloseOthers={() => undefined} onCloseAll={() => undefined}
      onNew={() => undefined} onOpen={() => undefined} onNewProtocol={() => undefined} onReconnect={() => undefined} onSplit={() => undefined}
      onClone={() => undefined}
      onActiveSession={() => undefined} onCloseSession={() => undefined}
      savedCommands={[{ id: 'c1', name: 'df -hT', command: 'df -hT' }]} onSavedCommandsChange={() => undefined} onSendCommand={async () => true} onPreferencesChange={() => undefined}
    />);
    expect(html).toContain('command-strip collapsed');
    expect(html).toContain('展开常用命令');
    expect(html).not.toContain('df -hT');
    expect(html).toContain('lucide-chevron-up');
  });
});
