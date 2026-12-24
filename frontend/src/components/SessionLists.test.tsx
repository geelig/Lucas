import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Profile, Session } from '../types';
import { Welcome } from './Welcome';
import { CommandPalette } from './MiscDialogs';
import { CommandDialog } from './CommandDialog';
import { ResourcePanel } from './ResourcePanel';

const profile: Profile = { id: 'p1', name: '备份服务器-192.168.30.35-renew', protocol: 'ssh', host: '192.168.30.35', port: 22355, username: 'renew' };
const session: Session = { id: 's1', profileId: 'p1', name: profile.name, protocol: 'ssh', state: 'connected', address: '192.168.30.35:22355' };
const clean = '>备份服务器</strong>';

describe('all session list surfaces', () => {
  it('cleans recent connections and command palette results', () => {
    expect(renderToStaticMarkup(<Welcome profiles={[profile]} onNew={() => undefined} onOpen={() => undefined} />)).toContain(clean);
    expect(renderToStaticMarkup(<CommandPalette profiles={[profile]} onOpen={() => undefined} onNew={() => undefined} onSettings={() => undefined} onCommand={() => undefined} onTheme={() => undefined} onImport={() => undefined} onClose={() => undefined} />)).toContain(clean);
  });

  it('cleans resource sessions and command targets without losing original labels', () => {
    const resources = renderToStaticMarkup(<ResourcePanel sessions={[session]} onFocus={() => undefined} onCloseSession={() => undefined} />);
    expect(resources).toContain(clean);
    expect(resources).toContain('title="备份服务器-192.168.30.35-renew"');
    const commands = renderToStaticMarkup(<CommandDialog sessions={[session]} activeSessionId="s1" saved={[]} onSavedChange={() => undefined} onSend={async () => ({ succeeded: ['s1'], failed: [] })} onClose={() => undefined} />);
    expect(commands).toContain(clean);
    expect(commands).toContain('title="备份服务器-192.168.30.35-renew"');
  });
});
