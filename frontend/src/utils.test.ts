import { describe, expect, it } from 'vitest';
import type { Profile, Session } from './types';
import { profileDisplayName, sessionDisplayName } from './utils';

const profile: Profile = { id: 'p1', name: '备份服务器-192.168.30.35-renew', protocol: 'ssh', host: '192.168.30.35', port: 22355, username: 'renew' };
const session: Session = { id: 's1', profileId: 'p1', name: profile.name, protocol: 'ssh', state: 'connected', address: '192.168.30.35:22355' };

describe('shared connection display names', () => {
  it('uses the same concise name for profiles and running sessions', () => {
    expect(profileDisplayName(profile)).toBe('备份服务器');
    expect(sessionDisplayName(session)).toBe('备份服务器');
    expect(sessionDisplayName({ ...session, address: 'renew@192.168.30.35:22355' })).toBe('备份服务器');
  });

  it('preserves custom names, local sessions and unknown addresses', () => {
    expect(profileDisplayName({ ...profile, name: '生产-master' })).toBe('生产-master');
    expect(sessionDisplayName({ ...session, name: '本地开发', address: '' })).toBe('本地开发');
    expect(sessionDisplayName({ ...session, name: '自定义节点', address: 'unknown' })).toBe('自定义节点');
  });
});
