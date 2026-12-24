import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { VersionBadge } from './VersionBadge';

describe('application version display', () => {
  it('shows the configured product version', () => {
    const html = renderToStaticMarkup(<VersionBadge />);
    expect(html).toMatch(/Nexio v\d+\.\d+\.\d+/);
    expect(html).toContain('<button type="button"');
    expect(html).toContain('打开 Nexio GitHub 仓库');
  });
});
