import { Check, Command, Keyboard, Monitor, Moon, PanelBottom, PanelRight, Sun, Type } from 'lucide-react';
import type { Preferences, ThemeName } from '../types';
import { Modal } from './UI';

const shortcuts = [
  ['快捷操作', '⌘ K'], ['新建连接', '⌘ N'], ['关闭标签页', '⌘ W'], ['终端搜索', '⌘ F'],
  ['显示或隐藏连接库', '⌘ B'], ['显示或隐藏文件', '⌘ J'], ['发送命令', '⌘ ↵'], ['向右分屏', '⌘ \\'],
  ['向下分屏', '⌘ ⇧ \\'], ['开始或停止录制', '⌘ R'], ['下一个标签页', '⌃ Tab'], ['全屏', 'F11'],
];

export function SettingsDialog({ preferences, onChange, onClose }: { preferences: Preferences; onChange: (value: Preferences) => void; onClose: () => void }) {
  const set = <K extends keyof Preferences>(key: K, value: Preferences[K]) => onChange({ ...preferences, [key]: value });
  return <Modal title="打造你的 HAMEL" subtitle="外观与工作区偏好仅保存在这台设备上。" onClose={onClose} size="large" footer={<button className="button primary" onClick={onClose}><Check size={15} />完成</button>}>
    <div className="settings-layout"><div className="settings-main">
      <section className="settings-section"><div className="settings-title"><Moon size={17} /><div><h3>界面主题</h3><p>无论白天夜晚，都有舒适的视觉体验。</p></div></div><div className="theme-grid">{([
        ['midnight', '深靛夜', '深邃靛灰', Moon], ['graphite', '石墨灰', '中性专注', Monitor], ['daylight', '日光白', '清晰明亮', Sun],
      ] as [ThemeName, string, string, typeof Moon][]).map(([value, label, detail, Icon]) => <button key={value} className={`theme-card theme-preview-${value} ${preferences.theme === value ? 'selected' : ''}`} onClick={() => set('theme', value)}><div className="theme-sample"><i /><span><b /><b /><b /></span><em /></div><div><Icon size={15} /><span><strong>{label}</strong><small>{detail}</small></span>{preferences.theme === value && <Check size={14} />}</div></button>)}</div></section>
      <section className="settings-section"><div className="settings-title"><Type size={17} /><div><h3>终端字体</h3><p>调整字号与字体，让内容清晰易读。</p></div></div><div className="settings-inline"><label className="field"><span>字体</span><select value={preferences.fontFamily} onChange={(event) => set('fontFamily', event.target.value)}><option value="SFMono-Regular, Menlo, monospace">SF Mono</option><option value="JetBrains Mono, Menlo, monospace">JetBrains Mono</option><option value="Menlo, monospace">Menlo</option><option value="Monaco, monospace">Monaco</option><option value="Courier New, monospace">Courier New</option></select></label><label className="field font-size-field"><span>字号</span><div className="stepper"><button onClick={() => set('fontSize', Math.max(10, preferences.fontSize - 1))}>−</button><input type="number" min="10" max="24" value={preferences.fontSize} onChange={(event) => set('fontSize', Math.min(24, Math.max(10, Number(event.target.value))))} /><button onClick={() => set('fontSize', Math.min(24, preferences.fontSize + 1))}>+</button></div></label></div><div className="font-preview"><span>hamel@studio</span><b> ~ </b><code>echo "连接，如此美好"</code><i>▋</i></div></section>
      <section className="settings-section"><div className="settings-title"><PanelRight size={17} /><div><h3>文件面板位置</h3><p>选择更符合你工作习惯的布局。</p></div></div><div className="segmented setting-segment"><button className={preferences.filePanelDock === 'right' ? 'selected' : ''} onClick={() => set('filePanelDock', 'right')}><PanelRight size={15} />右侧</button><button className={preferences.filePanelDock === 'bottom' ? 'selected' : ''} onClick={() => set('filePanelDock', 'bottom')}><PanelBottom size={15} />底部</button></div></section>
    </div><aside className="shortcut-panel"><div className="settings-title"><Keyboard size={17} /><div><h3>快捷键</h3><p>减少鼠标操作，让工作更流畅。</p></div></div><div className="shortcut-list">{shortcuts.map(([label, keys]) => <div key={label}><span>{label}</span><kbd>{keys}</kbd></div>)}</div><div className="shortcut-tip"><Command size={16} /><span>在 Windows 和 Linux 上使用 Ctrl 代替 ⌘。</span></div></aside></div>
  </Modal>;
}
