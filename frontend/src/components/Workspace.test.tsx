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
      onNew={() => undefined} onOpen={() => undefined} onNewProtocol={() => undefined} onSplit={() => undefined}
      onActiveSession={() => undefined} onCloseSession={() => undefined}
      savedCommands={[]} onSavedChange={() => undefined} onSendCommand={async () => true} onPreferencesChange={() => undefined}
    />);
    expect(html).toContain('向右分屏');
    expect(html).toContain('在终端中查找');
    expect(html).not.toContain('发送命令 (⌘Enter)');
    expect(html).not.toContain('显示或隐藏文件面板');
    expect(html).not.toContain('更多操作');
    expect(html).toContain('>备份服务器</strong>');
    expect(html).toContain('title="备份服务器-192.168.30.35-renew">备份服务器</span>');
  });
});
