import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Profile } from '../types';
import { ConnectionAddress } from './ConnectionAddress';

const profile: Profile = { id: 'p1', name: 'Server', protocol: 'ssh', host: '192.168.30.35', port: 22355, username: 'renew' };

describe('connection address colors', () => {
  it('separates username, host and port without changing the address', () => {
    const html = renderToStaticMarkup(<ConnectionAddress profile={profile} />);
    expect(html).toContain('class="address-user"');
    expect(html).toContain('class="address-host"');
    expect(html).toContain('class="address-port"');
    expect(html).toContain('renew@');
    expect(html).toContain('192.168.30.35');
    expect(html).toContain(':22355');
    expect(html).toContain('title="renew@192.168.30.35:22355"');
  });

  it('handles local profiles and raw session addresses', () => {
    expect(renderToStaticMarkup(<ConnectionAddress profile={{ ...profile, protocol: 'local' }} />)).toContain('这台设备');
    const raw = renderToStaticMarkup(<ConnectionAddress address="root@10.123.0.41:22" />);
    expect(raw).toContain('root@');
    expect(raw).toContain('10.123.0.41');
    expect(raw).toContain(':22');
  });
});
