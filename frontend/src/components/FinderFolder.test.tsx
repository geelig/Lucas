import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { FinderFolder } from './FinderFolder';

describe('Finder folder color depth', () => {
  it('uses deeper Finder blues without the global icon brightening filter', () => {
    const html = renderToStaticMarkup(<FinderFolder />);
    expect(html).toContain('#3594e8');
    expect(html).toContain('#2584d8');
    expect(html).not.toContain('#54b0ff');
  });
});
