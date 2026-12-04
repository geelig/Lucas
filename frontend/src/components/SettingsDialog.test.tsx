import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Preferences } from '../types';
import { SettingsDialog } from './SettingsDialog';

const preferences = {
  sidebarOpen: true,
  filePanelOpen: true,
  resourcePanelOpen: false,
  historyPanelEnabled: true,
  sessionDock: 'right',
  filePanelDock: 'bottom',
  resourceDock: 'left',
  historyDock: 'right',
  commandPanelOpen: true,
  resourceMetrics: true,
  metricsInterval: 5,
  resourceWarnings: true,
  resourceCpuWarn: 80,
  resourceMemoryWarn: 85,
  collapseGroups: true,
  followCwd: true,
  systemIcons: true,
  highContrastFiles: true,
} as Preferences;

function renderPanelSettings() {
  return renderToStaticMarkup(<SettingsDialog
    initialCategory="panels"
    preferences={preferences}
    onChange={() => undefined}
    onClose={() => undefined}
    onImport={() => undefined}
    onExport={() => undefined}
    onCustomize={() => undefined}
  />);
}

describe('panel settings', () => {
  it('renders an independent visibility switch and dock picker for every module', () => {
    const html = renderPanelSettings();

    for (const label of ['会话', '文件管理器', '资源管理器', '历史命令']) {
      expect(html).toContain(`role="switch"`);
      expect(html).toContain(`aria-label="${label}"`);
      expect(html).toContain(`aria-label="${label}位置"`);
    }
    expect(html).toContain('aria-checked="false" aria-label="资源管理器"');
    expect(html).toContain('底部');
    expect(html).not.toContain('右侧资源管理器');
  });

  it('explains combined tabs and whole-side resizing', () => {
    const html = renderPanelSettings();

    expect(html).toContain('同侧模块合并为页签');
    expect(html).toContain('每侧可整体拖动');
  });
});

describe('shortcut settings', () => {
  function renderShortcutSettings(value = preferences) {
    return renderToStaticMarkup(<SettingsDialog
      initialCategory="connection"
      preferences={value}
      onChange={() => undefined}
      onClose={() => undefined}
      onImport={() => undefined}
      onExport={() => undefined}
      onCustomize={() => undefined}
    />);
  }

  it('renders an editable row with capture, reset-free default and a switch for every action', () => {
    const html = renderShortcutSettings();

    expect(html).toContain('aria-label="启用快捷键"');
    expect(html).toContain('全部恢复默认');
    for (const label of ['快捷操作', '新建连接', '关闭标签页', '终端搜索', '显示或隐藏连接库', '显示或隐藏文件', '发送命令', '向右分屏', '向下分屏', '开始或停止录制', '切换标签页', '全屏', '打开设置']) {
      expect(html).toContain(`aria-label="修改${label}快捷键"`);
      expect(html).toContain(`aria-label="${label}快捷键开关"`);
    }
    expect(html).toContain('F11');
  });

  it('tolerates partial preferences and shows custom or disabled bindings', () => {
    const html = renderShortcutSettings({
      ...preferences,
      shortcutsEnabled: false,
      shortcutBindings: { fullscreen: '', palette: 'mod+p' },
    } as Preferences);

    expect(html).toContain('aria-checked="false" aria-label="启用快捷键"');
    expect(html).toContain('已停用');
    expect(html).toContain('aria-label="恢复全屏默认快捷键"');
    expect(html).toContain('aria-label="恢复快捷操作默认快捷键"');
    expect(html).not.toContain('>F11</kbd>');
  });
});
