import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { defaultPreferences } from '../preferences';
import { SettingsDialog } from './SettingsDialog';

describe('vim settings', () => {
  it('exposes the vim enhanced colors toggle in the terminal category', () => {
    const html = renderToStaticMarkup(<SettingsDialog
      initialCategory="terminal"
      preferences={{ ...defaultPreferences, vimEnhancedColors: true }}
      onChange={() => undefined}
      onClose={() => undefined}
      onImport={() => undefined}
      onExport={() => undefined}
      onCustomize={() => undefined}
    />);
    expect(html).toContain('aria-checked="true" aria-label="Vim 增强着色"');
    expect(html).toContain('.vimrc');
  });
});
