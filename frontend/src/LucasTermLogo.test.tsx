import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { LucasTermLogo } from './components/LucasTermLogo';

describe('LucasTerm logo', () => {
  it('renders the terminal prompt mark', () => {
    const html = renderToStaticMarkup(<LucasTermLogo size={22} />);
    expect(html).toContain('aria-label="LucasTerm"');
    expect(html).toContain('m9 9 7 7-7 7');
    expect(html).toContain('M18 23h6');
    expect(html).toContain('#6796E6');
    expect(html).toContain('#66D9EF');
  });
});
