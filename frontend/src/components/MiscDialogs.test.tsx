import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Profile } from '../types';
import { clampPaletteIndex, CommandPalette, visiblePaletteItems } from './MiscDialogs';

const profiles: Profile[] = Array.from({ length: 6 }, (_, index) => ({
  id: `p${index + 1}`, name: `Server ${index + 1}`, protocol: 'ssh', host: `host${index + 1}.test`, port: 22, username: 'root',
}));

describe('command palette visible navigation', () => {
  it('renders and navigates only the first nine actions', () => {
    expect(visiblePaletteItems(Array.from({ length: 12 }, (_, index) => index))).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(clampPaletteIndex(10, 9)).toBe(8);
    expect(clampPaletteIndex(10, 2)).toBe(1);
    expect(clampPaletteIndex(0, 0)).toBe(0);
  });

  it('does not render profile actions beyond the visible limit', () => {
    const html = renderToStaticMarkup(<CommandPalette
      profiles={profiles}
      onOpen={() => undefined} onNew={() => undefined} onSettings={() => undefined}
      onCommand={() => undefined} onTheme={() => undefined} onImport={() => undefined} onClose={() => undefined}
    />);

    expect(html).toContain('Server 4');
    expect(html).not.toContain('Server 5');
    expect(html).not.toContain('Server 6');
  });
});
