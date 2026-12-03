import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Session } from '../types';
import { ResourcePanel, resourceAlerts, usageLevel, type ResourceMetrics } from './ResourcePanel';

const session: Session = { id: 's1', profileId: 'p1', name: '测试接入', protocol: 'ssh', state: 'connected', address: '172.17.197.158:22355' };

const metrics: ResourceMetrics = {
  user: 'root',
  ip: '172.17.197.158',
  privateIps: ['172.17.197.158', '10.123.0.41'],
  publicIp: '8.130.213.219',
  cpuPercent: 86.4,
  memoryPercent: 45.2,
  memoryUsed: 1_700_000_000,
  memoryTotal: 3_970_000_000,
  rxPerSecond: 79_000,
  txPerSecond: 83_000,
  processes: [
    { pid: 2174, user: 'root', cpu: 96.5, memory: 0.7, command: '/usr/bin/monitor' },
    { pid: 10307, user: 'nginx', cpu: 0.8, memory: 62.4, command: 'nginx: worker process' },
  ],
};

function renderPanel(overrides: Partial<ResourceMetrics> = {}, props: Record<string, unknown> = {}) {
  return renderToStaticMarkup(<ResourcePanel
    sessions={[session]}
    activeId="s1"
    onFocus={() => undefined}
    onCloseSession={() => undefined}
    metrics={{ ...metrics, ...overrides }}
    {...props}
  />);
}

describe('resource usage levels', () => {
  it('grades usage against warn and danger thresholds', () => {
    expect(usageLevel(10, 80, 95)).toBe('ok');
    expect(usageLevel(80, 80, 95)).toBe('warn');
    expect(usageLevel(94.9, 80, 95)).toBe('warn');
    expect(usageLevel(95, 80, 95)).toBe('danger');
  });

  it('builds alerts only for values above thresholds', () => {
    expect(resourceAlerts(metrics, 80, 85)).toEqual(['CPU 使用率 86.4%，超过预警阈值 80%']);
    expect(resourceAlerts({ ...metrics, memoryPercent: 90 }, 80, 85)).toHaveLength(2);
    expect(resourceAlerts({ ...metrics, cpuPercent: 10 }, 80, 85)).toEqual([]);
  });
});

describe('resource panel addresses and colors', () => {
  it('shows copyable public and private addresses', () => {
    const html = renderPanel();
    expect(html).toContain('公网 IP');
    expect(html).toContain('内网 IP');
    expect(html).toContain('aria-label="复制 8.130.213.219"');
    expect(html).toContain('aria-label="复制 172.17.197.158"');
    expect(html).toContain('aria-label="复制 10.123.0.41"');
  });

  it('treats a public endpoint as the public address without duplicating it', () => {
    const html = renderPanel({ ip: '8.130.213.219', publicIp: '', privateIps: ['10.0.0.5'] });
    expect(html).toContain('aria-label="复制 8.130.213.219"');
    expect(html).toContain('aria-label="复制 10.0.0.5"');
    expect(html.match(/aria-label="复制 8\.130\.213\.219"/g)).toHaveLength(1);
  });

  it('renders placeholders when addresses are unavailable', () => {
    const html = renderPanel({ ip: '', publicIp: '', privateIps: [] });
    expect(html).toContain('未检测到');
  });

  it('colors CPU, memory and network metrics and process values', () => {
    const html = renderPanel();
    expect(html).toContain('resource-metric cpu level-warn');
    expect(html).toContain('resource-metric memory level-ok');
    expect(html).toContain('resource-metric network rx');
    expect(html).toContain('resource-metric network tx');
    expect(html).toContain('resource-process-value cpu level-danger');
    expect(html).toContain('resource-process-value memory level-warn');
  });

  it('shows an inline alert banner for high usage and can be disabled', () => {
    const html = renderPanel();
    expect(html).toContain('role="alert"');
    expect(html).toContain('超过预警阈值 80%');
    expect(renderPanel({}, { warnEnabled: false })).not.toContain('role="alert"');
  });

  it('honors custom thresholds', () => {
    expect(renderPanel({}, { cpuWarn: 90 })).not.toContain('role="alert"');
    expect(renderPanel({}, { cpuWarn: 60 })).toContain('超过预警阈值 60%');
  });
});
