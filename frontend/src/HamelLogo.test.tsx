import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { HamelLogo } from './components/HamelLogo';

describe('HAMEL logo', () => {
  it('renders a compact original vector mark with an accessible title', () => {
    const html = renderToStaticMarkup(<HamelLogo size={22} />);
    expect(html).toContain('<svg width="22" height="22"');
    expect(html).toContain('aria-label="HAMEL"');
    expect(html).toContain('stroke="url(#');
    expect(html).toContain('#5EEAD4');
    expect(html).toContain('#60A5FA');
  });
});
