import type { Profile } from '../types';
import { displayAddress } from '../utils';

type AddressParts = { user?: string; host: string; port?: string };

function profileParts(profile: Profile): AddressParts {
  if (profile.protocol === 'local') return { host: '这台设备' };
  if (profile.protocol === 'serial') return { host: profile.serialPort || '串口设备' };
  return {
    user: profile.username ? `${profile.username}@` : undefined,
    host: profile.host || '尚未配置',
    port: profile.port ? `:${profile.port}` : undefined,
  };
}

function rawParts(address: string): AddressParts {
  let authority = address;
  let user: string | undefined;
  const at = authority.lastIndexOf('@');
  if (at >= 0) { user = `${authority.slice(0, at)}@`; authority = authority.slice(at + 1); }
  if (authority.startsWith('[')) {
    const end = authority.indexOf(']');
    if (end > 0) return { user, host: authority.slice(0, end + 1), port: authority.slice(end + 1) || undefined };
  }
  const port = /:\d+$/.exec(authority)?.[0];
  return { user, host: port ? authority.slice(0, -port.length) : authority, port };
}

export function ConnectionAddress({ profile, address, className }: { profile?: Profile; address?: string; className?: string }) {
  const title = profile ? displayAddress(profile) : address || '';
  const parts = profile ? profileParts(profile) : rawParts(title);
  return <small className={`connection-address${className ? ` ${className}` : ''}`} title={title}>
    {parts.user && <span className="address-user">{parts.user}</span>}
    <span className="address-host">{parts.host}</span>
    {parts.port && <span className="address-port">{parts.port}</span>}
  </small>;
}
