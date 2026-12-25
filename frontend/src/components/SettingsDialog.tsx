import { useEffect, useState } from 'react';
import {
  Check, Command, History, ArrowUpDown, Moon, Monitor, Palette, Plus, RefreshCw,
  Settings2, SquareTerminal, Sun, Type,
} from 'lucide-react';
import type { Preferences, ThemeName } from '../types';
import { Modal } from './UI';
import { backend } from '../backend';
import { SHORTCUT_ACTIONS, bindingFromEvent, formatBinding, resolveBinding, type ShortcutActionId } from '../shortcuts';
import { SettingsCategoryList } from './SettingsCategoryList';
import { SettingsPanels, SettingsSection, categories, type Category } from './SettingsPanels';
import './SettingsDialog.css';

interface SettingsDialogProps {
  preferences: Preferences;
  onChange: (value: Preferences) => void;
  onClose: () => void;
  initialCategory?: Category;
  onImport: () => void;
  onExport: () => void;
  onCustomize: () => void;
  onOpenPalette?: () => void;
  onOpenHistory?: () => void;
  onOpenTransfers?: () => void;
  onOpenShell?: () => void;
  onNewConnection?: () => void;
  onRefreshProfiles?: () => void;
  onOpenSettings?: () => void;
}

export function SettingsDialog({
  preferences, onChange, onClose, onImport, onExport, onCustomize,
  onOpenPalette, onOpenHistory, onOpenTransfers, onOpenShell,
  onNewConnection, onRefreshProfiles, onOpenSettings, initialCategory = 'appearance',
}: SettingsDialogProps) {
  const set = <K extends keyof Preferences>(key: K, value: Preferences[K]) => onChange({ ...preferences, [key]: value });
  const [category, setCategory] = useState<Category>(initialCategory);
  const [configDir, setConfigDir] = useState('');
  const [configMessage, setConfigMessage] = useState('');
  const [recording, setRecording] = useState<ShortcutActionId | null>(null);
  const [shortcutNotice, setShortcutNotice] = useState('');
  const shortcutBindings = preferences.shortcutBindings ?? {};
  const shortcutsEnabled = preferences.shortcutsEnabled ?? true;
  const setBinding = (id: string, binding: string | null) => {
    const next = { ...shortcutBindings };
    if (binding === null) delete next[id]; else next[id] = binding;
    onChange({ ...preferences, shortcutBindings: next });
  };
  useEffect(() => { void backend.configDirectory().then(setConfigDir); }, []);
  useEffect(() => {
    if (!recording) return;
    const handler = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape') { setRecording(null); setShortcutNotice(''); return; }
      const binding = bindingFromEvent(event);
      if (!binding) return;
      const conflict = SHORTCUT_ACTIONS.find((item) => {
        if (item.id === recording) return false;
        const other = resolveBinding(item, preferences);
        return other !== '' && other === binding;
      });
      setBinding(recording, binding);
      setRecording(null);
      setShortcutNotice(conflict ? `注意：「${conflict.label}」也在使用 ${formatBinding(binding)}，列表中靠前的动作会生效。` : '');
    };
    window.addEventListener('keydown', handler, true);
    return () => window.removeEventListener('keydown', handler, true);
  }, [recording, preferences]);

  const activeCategory = categories.find((item) => item.id === category) ?? categories[0];
  const panelActions = [
    { label: '快捷操作', detail: '搜索连接并执行常用操作', icon: Command, callback: onOpenPalette },
    { label: '历史命令', detail: '查看、筛选和重新发送历史命令', icon: History, callback: onOpenHistory },
    { label: '文件传输', detail: '查看上传、下载和传输进度', icon: ArrowUpDown, callback: onOpenTransfers },
    { label: '本地 Shell', detail: '打开一个本地终端会话', icon: SquareTerminal, callback: onOpenShell },
    { label: '新建连接', detail: '创建新的远程或本地会话', icon: Plus, callback: onNewConnection },
    { label: '刷新连接库', detail: '重新读取已保存的连接配置', icon: RefreshCw, callback: onRefreshProfiles },
    { label: '设置中心', detail: '打开 LucasTerm 设置', icon: Settings2, callback: onOpenSettings },
  ].filter((item) => item.callback);

  return <Modal title="LucasTerm 设置" subtitle="外观、连接与工作区偏好仅保存在这台设备上。" onClose={onClose} size="large" footer={<button className="button primary" onClick={onClose}><Check size={15} />完成</button>}>
    <div className="lucasterm-settings">
      <SettingsCategoryList categories={categories} category={category} onSelect={setCategory} />

      <main className="lucasterm-settings-content" key={category}>
        <header className="lucasterm-settings-content-header">
          <h3>{activeCategory.label}</h3>
          <p>{activeCategory.detail}</p>
        </header>

        {category === 'appearance' ? <>
          <SettingsSection icon={Moon} title="界面主题" detail="无论白天夜晚，都有舒适的视觉体验。">
            <div className="theme-grid">{([
              ['midnight', '深靛夜', '深邃靛灰', Moon], ['graphite', '石墨灰', '中性专注', Monitor], ['daylight', '日光白', '清晰明亮', Sun],
            ] as [ThemeName, string, string, typeof Moon][]).map(([value, label, detail, Icon]) => <button key={value} className={`theme-card theme-preview-${value} ${preferences.theme === value ? 'selected' : ''}`} onClick={() => set('theme', value)}><div className="theme-sample"><i /><span><b /><b /><b /></span><em /></div><div><Icon size={15} /><span><strong>{label}</strong><small>{detail}</small></span>{preferences.theme === value && <Check size={14} />}</div></button>)}</div>
          </SettingsSection>
          <button className="button secondary appearance-entry-button" onClick={onCustomize}><Palette size={15} />界面自定义（颜色与布局实时预览）</button>
          <SettingsSection icon={Type} title="终端字体" detail="调整字号与字体，让内容清晰易读。">
            <div className="settings-inline"><label className="field"><span>字体</span><select value={preferences.fontFamily} onChange={(event) => set('fontFamily', event.target.value)}><option value="ui-monospace, SFMono-Regular, Menlo, monospace">SF Mono</option><option value="JetBrains Mono, Menlo, monospace">JetBrains Mono</option><option value="Menlo, monospace">Menlo</option><option value="Monaco, monospace">Monaco</option><option value="Courier New, monospace">Courier New</option></select></label><label className="field font-size-field"><span>字号</span><div className="stepper"><button onClick={() => set('fontSize', Math.max(10, preferences.fontSize - 1))}>−</button><input type="number" min="10" max="24" value={preferences.fontSize} onChange={(event) => set('fontSize', Math.min(24, Math.max(10, Number(event.target.value))))} /><button onClick={() => set('fontSize', Math.min(24, preferences.fontSize + 1))}>+</button></div></label></div>
            <div className="font-preview"><span>lucasterm@studio</span><b> ~ </b><code>echo "连接，如此美好"</code><i>▋</i></div>
          </SettingsSection>
        </> : <SettingsPanels
          category={category}
          preferences={preferences}
          set={set}
          onImport={onImport}
          onExport={onExport}
          panelActions={panelActions}
          configDir={configDir}
          setConfigDir={setConfigDir}
          configMessage={configMessage}
          setConfigMessage={setConfigMessage}
          shortcutsEnabled={shortcutsEnabled}
          shortcutBindings={shortcutBindings}
          recording={recording}
          setRecording={setRecording}
          shortcutNotice={shortcutNotice}
          setShortcutNotice={setShortcutNotice}
          setBinding={setBinding}
        />}
      </main>
    </div>
  </Modal>;
}
