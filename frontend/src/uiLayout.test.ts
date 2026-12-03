import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8');
const styles = read('./styles.css');
const dock = read('./panel-dock.css');
const terminal = read('./terminal-unified.css');
const reference = read('./reference.css');
const files = read('./file-table.css');
const polish = read('./polish.css');
const commands = read('./components/CommandDock.tsx');
const history = read('./components/ResourceHistory.tsx');
const resources = read('./components/ResourcePanel.tsx');

function block(source: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = source.match(new RegExp(`(?:^|\\n)\\s*${escaped}\\s*\\{([^}]*)\\}`));
  expect(match, `missing style: ${selector}`).not.toBeNull();
  return match![1];
}

describe('aligned workbench rhythm', () => {
  it('uses one 44px top bar and vertically centered 32px controls', () => {
    expect(block(styles, '.workspace-header')).toContain('height: 44px');
    expect(block(dock, '.panel-dock-tabs')).toContain('height: 44px');
    expect(block(dock, '.panel-dock-tabs .panel-dock-tab-scroll > button')).toContain('height: 32px');
    expect(block(dock, '.panel-dock-tabs > .left-panel-settings')).toContain('height: 32px');
  });

  it('aligns terminal, file, resource and history secondary rows at 32px', () => {
    expect(block(terminal, '.pane-caption')).toContain('height: 32px');
    expect(block(files, '.file-table-heading')).toContain('height: 32px');
    expect(block(files, '.file-toolbar')).toContain('height: 32px');
    expect(block(files, '.file-panel .path-bar')).toContain('height: 32px');
    expect(block(files, '.file-panel .breadcrumbs')).toContain('height: 32px');
    expect(block(files, '.file-table .file-row')).toContain('min-height: 36px');
    expect(block(polish, '.sidebar .search-box')).toContain('height: 32px');
    expect(block(polish, '.sidebar .search-box')).toContain('margin: 0 8px 8px');
    expect(block(reference, '.panel-dock .resource-panel .resource-filter')).toContain('height: 32px');
    expect(block(history, '.resource-history-body')).toContain('padding: 0 9px 7px');
    expect(block(history, '.resource-history-search')).toContain('height: 32px');
    expect(block(resources, '.resource-live-heading')).toContain('height: 32px');
    expect(block(resources, '.resource-live-heading')).toContain('padding-top: 0');
  });

  it('keeps command and application status bars at the same stable height', () => {
    expect(block(styles, '.workspace-status')).toContain('height: 32px');
    expect(block(styles, '.workspace-status')).toContain('font-size: 10px');
    expect(block(files, '.file-panel .file-footer')).toContain('height: 32px');
  });

  it('keeps saved commands in a slim strip below the terminal, never in the status bar', () => {
    expect(block(commands, '.command-strip')).toContain('height: 36px');
    expect(block(commands, '.command-chip')).toContain('height: 24px');
    expect(commands).not.toContain('status-commands');
    expect(commands).not.toContain('workspace-status');
    expect(commands).not.toContain('command-dock');
    expect(styles).toMatch(/\.workspace-status \.status-left, \.workspace-status \.status-right \{[^}]*flex: none/);
    const app = read('./App.tsx');
    expect(app).not.toContain('status-session');
    expect(app).not.toContain('ConnectionAddress');
    expect(styles).not.toContain('.workspace-status .status-session');
  });

  it('uses explicit text line heights instead of font-dependent vertical drift', () => {
    expect(block(dock, '.panel-dock-tabs .panel-dock-tab-scroll > button')).toContain('line-height: 16px');
    expect(block(terminal, '.pane-caption')).toContain('line-height: 16px');
    expect(block(history, '.resource-history-search input')).toContain('line-height: 16px');
    expect(block(styles, '.workspace-status')).toContain('line-height: 14px');
  });

  it('aligns every session icon and label on one shared vertical axis', () => {
    expect(block(polish, '.sidebar .group-content')).toContain('margin-left: 0');
    expect(block(polish, '.sidebar .group-content')).toContain('border-left: 0');
    expect(block(polish, '.sidebar .group-toggle')).toContain('width: 14px');
    expect(block(polish, '.sidebar .group-name')).toContain('gap: 8px');
  });

  it('gives tree rows and content a relaxed but uniform rhythm', () => {
    const flat = read('./apple-design.css');
    expect(flat).toMatch(/\.sidebar \.group-row, \.sidebar \.profile-row \{[^}]*min-height: 38px/);
    expect(flat).toMatch(/\.resource-history-row \{[^}]*min-height: 40px/);
    expect(block(flat, '.preference-row')).toContain('padding: 12px 0');
    expect(block(polish, '.sidebar .profile-row')).toContain('min-height: 38px');
  });
});
