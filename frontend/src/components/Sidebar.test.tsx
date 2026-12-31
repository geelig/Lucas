import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Group, Profile } from '../types';
import { profileDisplayName } from '../utils';
import { profileRowClass, Sidebar } from './Sidebar';

const profile: Profile = { id: 'p1', name: 'Server', protocol: 'ssh', host: 'example.test', port: 22, username: 'root' };

describe('session activation', () => {
  it('tells users to double-click to connect', () => {
    const html = renderToStaticMarkup(<Sidebar
      profiles={[profile]} groups={[]} sessions={[]}
      onOpen={() => undefined} onNew={() => undefined} onEdit={() => undefined}
      onDuplicate={() => undefined} onDelete={() => undefined} onMoveProfile={() => undefined}
      onGroupNew={() => undefined} onGroupEdit={() => undefined} onGroupDelete={() => undefined}
      onGroupMove={() => undefined} collapseGroups systemIcons={false}
      onDetectGroupOS={() => undefined} detectingGroup={false}
    />);
    expect(html).toContain('单击定位，双击连接 Server（可多开窗口）；右键编辑');
    expect(html).not.toContain('title="连接到 Server；右键编辑"');
  });

  it('separates single-click selection from the connected session', () => {
    expect(profileRowClass(false, true)).toContain('selected');
    expect(profileRowClass(false, true)).not.toContain('current');
    expect(profileRowClass(true, false)).toContain('current');
    expect(profileRowClass(true, false)).not.toContain('selected');
  });
});

describe('clean session list', () => {
  it.each([
    ['备份服务器-192.168.30.35-renew', '192.168.30.35', 'renew', '备份服务器'],
    ['APP出单接入服务器-172.17.23.110-tomcat', '172.17.23.110', 'tomcat', 'APP出单接入服务器'],
    ['存储服务器-192.168.30.29', '192.168.30.29', 'tomcat', '存储服务器'],
    ['claims理赔-31-172.31.3.2', '172.31.3.2', 'tomcat', 'claims理赔-31'],
    ['yace-10.123.0.41', '10.123.0.41', 'root', 'yace'],
  ])('removes only duplicated connection details from %s', (name, host, username, expected) => {
    expect(profileDisplayName({ ...profile, name, host, username })).toBe(expected);
  });

  it('preserves meaningful custom names and never hides the original tooltip', () => {
    const custom = { ...profile, name: '生产-master', host: '192.168.1.10', username: 'root' };
    expect(profileDisplayName(custom)).toBe('生产-master');
    const html = renderToStaticMarkup(<Sidebar
      profiles={[{ ...profile, name: '备份服务器-192.168.30.35-renew', host: '192.168.30.35', username: 'renew', port: 22355 }]}
      groups={[]} sessions={[]} onOpen={() => undefined} onNew={() => undefined} onEdit={() => undefined}
      onDuplicate={() => undefined} onDelete={() => undefined} onMoveProfile={() => undefined}
      onGroupNew={() => undefined} onGroupEdit={() => undefined} onGroupDelete={() => undefined}
      onGroupMove={() => undefined} collapseGroups systemIcons={false}
      onDetectGroupOS={() => undefined} detectingGroup={false}
    />);
    expect(html).toContain('<strong>备份服务器</strong>');
    expect(html).toContain('renew@192.168.30.35:22355');
    expect(html).toContain('双击连接 备份服务器-192.168.30.35-renew');
  });

  it('places grouped sessions one level below their folders', () => {
    const groups: Group[] = [{ id: 'g1', name: 'IMC', order: 0 }, { id: 'g2', name: 'Nested', parentId: 'g1', order: 0 }];
    const profiles = [{ ...profile, id: 'direct', groupId: 'g1' }, { ...profile, id: 'child', groupId: 'g2' }, { ...profile, id: 'root', groupId: '' }];
    const html = renderToStaticMarkup(<Sidebar
      profiles={profiles} groups={groups} sessions={[]} collapseGroups={false}
      onOpen={() => undefined} onNew={() => undefined} onEdit={() => undefined}
      onDuplicate={() => undefined} onDelete={() => undefined} onMoveProfile={() => undefined}
      onGroupNew={() => undefined} onGroupEdit={() => undefined} onGroupDelete={() => undefined}
      onGroupMove={() => undefined} systemIcons={false} onDetectGroupOS={() => undefined} detectingGroup={false}
    />);
    expect(html).toContain('class="profile-row" style="padding-left:28px"');
    expect(html).toContain('class="profile-row" style="padding-left:48px"');
    expect(html).toContain('class="group-row " style="padding-left:20px"');
    expect(html).toContain('<small>1</small>');
    expect(html).not.toContain('1 项');
  });
});
