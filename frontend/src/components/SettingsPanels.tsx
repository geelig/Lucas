import type { ReactNode } from 'react';
import {
  Check, ChevronRight, Command, Database, Download, Keyboard, LayoutGrid, Monitor,
  PanelBottom, PanelLeft, PanelRight, Palette, Plug, RotateCcw, Terminal, Type, Upload,
} from 'lucide-react';
import type { Preferences } from '../types';
import { backend } from '../backend';
import { DEFAULT_HIGH_RISK_RULES } from '../terminalInputGuard';
import { SHORTCUT_ACTIONS, formatBinding, isMacPlatform, resolveBinding, type ShortcutActionId } from '../shortcuts';

export const categories = [
  { id: 'appearance', label: '外观', detail: '主题、字体与界面颜色', icon: Palette },
  { id: 'terminal', label: '终端', detail: '配色与终端操作', icon: Terminal },
  { id: 'panels', label: '面板', detail: '布局、文件与工作区', icon: LayoutGrid },
  { id: 'connection', label: '连接', detail: '默认会话与快捷键', icon: Plug },
  { id: 'data', label: '数据', detail: '配置目录、导入导出与密码', icon: Database },
] as const;

export type Category = typeof categories[number]['id'];

export function PreferenceToggle({ label, detail, value, onChange }: { label: string; detail: string; value: boolean; onChange: (value: boolean) => void }) {
  return <div className="preference-row"><span><strong>{label}</strong><small>{detail}</small></span><button type="button" role="switch" aria-checked={value} aria-label={label} className={`toggle ${value ? 'on' : ''}`} onClick={() => onChange(!value)}><i /></button></div>;
}

export function PanelDockPicker<T extends 'left' | 'right' | 'bottom'>({ label, value, onChange, includeBottom = false }: {
  label: string;
  value: T;
  onChange: (value: T) => void;
  includeBottom?: boolean;
}) {
  return <div className="field">
    <span>{label}位置</span>
    <div className="segmented setting-segment" role="group" aria-label={`${label}位置`}>
      <button type="button" className={value === 'left' ? 'selected' : ''} aria-pressed={value === 'left'} onClick={() => onChange('left' as T)}><PanelLeft size={15} />左侧</button>
      <button type="button" className={value === 'right' ? 'selected' : ''} aria-pressed={value === 'right'} onClick={() => onChange('right' as T)}><PanelRight size={15} />右侧</button>
      {includeBottom && <button type="button" className={value === 'bottom' ? 'selected' : ''} aria-pressed={value === 'bottom'} onClick={() => onChange('bottom' as T)}><PanelBottom size={15} />底部</button>}
    </div>
  </div>;
}

export function SettingsSection({ icon: Icon, title, detail, children }: { icon: typeof PanelLeft; title: string; detail: string; children: ReactNode }) {
  return <section className="settings-section lucasterm-settings-section">
    <div className="settings-title"><Icon size={17} /><div><h3>{title}</h3><p>{detail}</p></div></div>
    <div className="settings-group-card">{children}</div>
  </section>;
}

interface SettingsPanelsProps {
  category: Category;
  preferences: Preferences;
  set: <K extends keyof Preferences>(key: K, value: Preferences[K]) => void;
  onImport: () => void;
  onExport: () => void;
  panelActions: { label: string; detail: string; icon: typeof Command; callback?: () => void }[];
  configDir: string;
  setConfigDir: (value: string) => void;
  configMessage: string;
  setConfigMessage: (value: string) => void;
  shortcutsEnabled: boolean;
  shortcutBindings: Record<string, string>;
  recording: ShortcutActionId | null;
  setRecording: (value: ShortcutActionId | null) => void;
  shortcutNotice: string;
  setShortcutNotice: (value: string) => void;
  setBinding: (id: string, binding: string | null) => void;
}

/** Category contents other than appearance; the appearance panel stays next to
 *  the dialog because its font selector is pinned by a source-text test. */
export function SettingsPanels({
  category, preferences, set, onImport, onExport, panelActions, configDir, setConfigDir,
  configMessage, setConfigMessage, shortcutsEnabled, shortcutBindings, recording, setRecording,
  shortcutNotice, setShortcutNotice, setBinding,
}: SettingsPanelsProps) {
  return <>
    {category === 'terminal' && <SettingsSection icon={Command} title="终端与操作" detail="配色、时间戳和鼠标行为均可独立调整。">
      <label className="field palette-field"><span>终端配色</span><select value={preferences.terminalPalette} onChange={(event) => set('terminalPalette', event.target.value as Preferences['terminalPalette'])}><option value="windterm">WindTerm（默认）</option><option value="soft">柔和</option><option value="vivid">鲜明</option><option value="classic">经典</option></select></label>
      <label className="field"><span>终端行距</span><select aria-label="终端行距" value={preferences.terminalLineHeight} onChange={(event) => set('terminalLineHeight', Number(event.target.value))}><option value={1}>紧凑</option><option value={1.15}>标准</option><option value={1.25}>舒适</option><option value={1.3}>宽松（默认）</option></select></label>
      <label className="field"><span>终端字距</span><select aria-label="终端字距" value={preferences.terminalLetterSpacing} onChange={(event) => set('terminalLetterSpacing', Number(event.target.value))}><option value={0}>紧凑</option><option value={0.5}>舒适（默认）</option><option value={1}>宽松</option></select></label>
      <div className="preference-list">
        <PreferenceToggle label="语义着色" detail="为未着色的权限、用户、目录和文件输出补充颜色。" value={preferences.semanticColors} onChange={(value) => set('semanticColors', value)} />
        <PreferenceToggle label="清屏保留回滚历史" detail="执行 clear 后仍可向上滚动查看之前的输出；关闭则按标准行为清除历史。" value={preferences.preserveScrollback} onChange={(value) => set('preserveScrollback', value)} />
        <PreferenceToggle label="Vim 增强着色" detail="本地会话没有 .vimrc 时自动开启 Vim 语法高亮，并回应 Vim 的终端背景色查询；已有 .vimrc 时保持原配置。" value={preferences.vimEnhancedColors} onChange={(value) => set('vimEnhancedColors', value)} />
        <PreferenceToggle label="命令输出折叠" detail="在提示符左侧显示 −/+，点击折叠或展开该命令的输出。" value={preferences.outputFolding} onChange={(value) => set('outputFolding', value)} />
        <PreferenceToggle label="显示行时间戳" detail="在每个新终端行前显示本地时间。" value={preferences.showTimestamps} onChange={(value) => set('showTimestamps', value)} />
        <PreferenceToggle label="压缩连续空行" detail="去除登录横幅等输出中的空行，让所有行与命令输出保持相同行距。" value={preferences.compactBlankLines} onChange={(value) => set('compactBlankLines', value)} />
        <PreferenceToggle label="选择即复制" detail="鼠标左键选择文本后自动复制。" value={preferences.selectCopy} onChange={(value) => set('selectCopy', value)} />
        <PreferenceToggle label="右键直接粘贴" detail="终端内右键立即粘贴剪贴板内容（默认开启）；关闭后右键弹出克隆/粘贴/查找菜单。标签页右键始终提供克隆菜单。" value={preferences.rightClickPaste} onChange={(value) => set('rightClickPaste', value)} />
        <PreferenceToggle label="多行粘贴确认" detail="粘贴多行内容前显示预览，确认后才发送。" value={preferences.pasteWarning} onChange={(value) => set('pasteWarning', value)} />
        <PreferenceToggle label="高风险命令保护" detail="按下方规则拦截危险命令并显示警告。" value={preferences.commandGuard} onChange={(value) => set('commandGuard', value)} />
        {preferences.commandGuard && <div className="command-rules"><label className="field"><span>高风险命令规则</span><textarea className="command-input" aria-label="高风险命令规则" rows={7} value={preferences.commandRules} onChange={(event) => set('commandRules', event.target.value)} placeholder="每行一条，例如：docker rm" /></label><p className="field-help">每行一条，按命令开头匹配；支持 sudo、链式命令和自定义多词规则。空行及 # 开头的注释会被忽略。</p><button type="button" className="button secondary" onClick={() => set('commandRules', DEFAULT_HIGH_RISK_RULES)}>恢复默认规则</button></div>}
        <PreferenceToggle label="启用 ZMODEM" detail="识别 sz/rz 控制序列并接收文件，不再显示 **B000…。" value={preferences.zmodemEnabled} onChange={(value) => set('zmodemEnabled', value)} />
      </div>
    </SettingsSection>}

    {category === 'panels' && <>
      <SettingsSection icon={PanelLeft} title="模块显示与位置" detail="同侧模块合并为页签，每侧可整体拖动调整宽度。">
        <div className="preference-list">
          <div>
            <PreferenceToggle label="会话" detail="显示连接、分组和系统图标。" value={preferences.sidebarOpen} onChange={(value) => set('sidebarOpen', value)} />
            <PanelDockPicker label="会话" value={preferences.sessionDock} onChange={(value) => set('sessionDock', value)} />
          </div>
          <div>
            <PreferenceToggle label="文件管理器" detail="显示远程文件列表与目录导航。" value={preferences.filePanelOpen} onChange={(value) => set('filePanelOpen', value)} />
            <PanelDockPicker label="文件管理器" value={preferences.filePanelDock} onChange={(value) => set('filePanelDock', value)} includeBottom />
          </div>
          <div>
            <PreferenceToggle label="资源管理器" detail="显示已连接终端、状态和运行时间。" value={preferences.resourcePanelOpen} onChange={(value) => set('resourcePanelOpen', value)} />
            <PanelDockPicker label="资源管理器" value={preferences.resourceDock} onChange={(value) => set('resourceDock', value)} />
          </div>
          <div>
            <PreferenceToggle label="历史命令" detail="显示可筛选、可重新发送的历史命令。" value={preferences.historyPanelEnabled} onChange={(value) => set('historyPanelEnabled', value)} />
            <PanelDockPicker label="历史命令" value={preferences.historyDock} onChange={(value) => set('historyDock', value)} />
          </div>
        </div>
      </SettingsSection>
      <SettingsSection icon={Monitor} title="工作区与文件" detail="管理命令面板、目录跟随和资源信息。">
        <div className="preference-list">
          <PreferenceToggle label="常用命令工具条" detail="在终端下方显示常用命令工具条，单击即发送；用工具条右侧的小三角向下收起、向上展开。" value={preferences.commandPanelOpen} onChange={(value) => set('commandPanelOpen', value)} />
          <PreferenceToggle label="实时资源指标" detail="仅采集当前会话的 CPU、内存、带宽和进程。" value={preferences.resourceMetrics} onChange={(value) => set('resourceMetrics', value)} />
          <label className="field"><span>资源采样间隔</span><select disabled={!preferences.resourceMetrics} value={preferences.metricsInterval} onChange={(event) => set('metricsInterval', Number(event.target.value))}><option value={3}>3 秒</option><option value={5}>5 秒</option><option value={10}>10 秒</option></select></label>
          <PreferenceToggle label="资源高负载预警" detail="CPU 或内存超过阈值时，在资源管理器标红并弹出提示。" value={preferences.resourceWarnings} onChange={(value) => set('resourceWarnings', value)} />
          <label className="field"><span>CPU 预警阈值</span><select disabled={!preferences.resourceWarnings} value={preferences.resourceCpuWarn} onChange={(event) => set('resourceCpuWarn', Number(event.target.value))}><option value={60}>60%</option><option value={70}>70%</option><option value={80}>80%</option><option value={90}>90%</option></select></label>
          <label className="field"><span>内存预警阈值</span><select disabled={!preferences.resourceWarnings} value={preferences.resourceMemoryWarn} onChange={(event) => set('resourceMemoryWarn', Number(event.target.value))}><option value={70}>70%</option><option value={80}>80%</option><option value={85}>85%</option><option value={90}>90%</option><option value={95}>95%</option></select></label>
          <PreferenceToggle label="默认折叠分组" detail="启动时收起全部分组，展开状态仍可手动调整。" value={preferences.collapseGroups} onChange={(value) => set('collapseGroups', value)} />
          <PreferenceToggle label="文件跟随终端目录" detail="终端执行 cd 后，文件面板自动进入对应目录。" value={preferences.followCwd} onChange={(value) => set('followCwd', value)} />
          <PreferenceToggle label="显示系统图标" detail="按 macOS、Linux、Windows 或设备类型显示图标。" value={preferences.systemIcons} onChange={(value) => set('systemIcons', value)} />
          <PreferenceToggle label="文件高对比度" detail="增强目录名称和次要信息的可读性。" value={preferences.highContrastFiles} onChange={(value) => set('highContrastFiles', value)} />
        </div>
      </SettingsSection>
      {panelActions.length > 0 && <SettingsSection icon={LayoutGrid} title="面板与操作" detail="集中使用原顶部工具栏的功能。">
        <div className="lucasterm-settings-actions">{panelActions.map(({ label, detail, icon: Icon, callback }) => <button type="button" className="lucasterm-settings-action" key={label} onClick={callback}><span><Icon size={17} /></span><div><strong>{label}</strong><small>{detail}</small></div><ChevronRight size={14} className="lucasterm-settings-action-chevron" /></button>)}</div>
      </SettingsSection>}
    </>}

    {category === 'connection' && <>
      <SettingsSection icon={Monitor} title="默认会话" detail="新建连接时自动使用这些值，仍可在表单中单独修改。">
        <div className="form-grid"><label className="field"><span>默认 Shell</span><input value={preferences.defaultShell} onChange={(event) => set('defaultShell', event.target.value)} placeholder="/bin/zsh" /></label><label className="field"><span>默认工作目录</span><div className="input-with-icon"><input value={preferences.defaultDirectory} onChange={(event) => set('defaultDirectory', event.target.value)} placeholder="~" /><button type="button" onClick={() => void backend.pickFolder('选择默认工作目录').then((path) => { if (path) set('defaultDirectory', path); })}>选择</button></div></label><label className="field"><span>默认 SSH 端口</span><input type="number" min="1" max="65535" value={preferences.defaultSSHPort} onChange={(event) => set('defaultSSHPort', Number(event.target.value))} /></label><label className="field"><span>默认用户名</span><input value={preferences.defaultUsername} onChange={(event) => set('defaultUsername', event.target.value)} placeholder="可选" /></label></div>
      </SettingsSection>
      <SettingsSection icon={Keyboard} title="快捷键" detail="每个快捷键都可以改键或单独停用，也可一键关闭全部。">
        <div className="preference-list">
          <PreferenceToggle label="启用快捷键" detail="关闭后所有快捷键停用；下方每个快捷键还可独立开关。" value={shortcutsEnabled} onChange={(value) => set('shortcutsEnabled', value)} />
        </div>
        <div className="shortcut-toolbar">
          <button type="button" className="button secondary" onClick={() => { setRecording(null); set('shortcutBindings', {}); setShortcutNotice('已恢复全部默认快捷键。'); }}><RotateCcw size={14} />全部恢复默认</button>
          <span className="field-help">点击按键框后按下新组合键即可改键，Esc 取消。</span>
        </div>
        <div className="shortcut-list shortcut-editor">
          {SHORTCUT_ACTIONS.map((action) => {
            const binding = resolveBinding(action, preferences);
            const enabled = binding !== '';
            const customized = Object.prototype.hasOwnProperty.call(shortcutBindings, action.id) && binding !== action.defaultBinding;
            const capturing = recording === action.id;
            return <div key={action.id} className={enabled && shortcutsEnabled ? '' : 'shortcut-off'}>
              <span className="shortcut-label">{action.label}</span>
              <button
                type="button"
                className={`shortcut-capture ${capturing ? 'recording' : ''}`}
                aria-label={`修改${action.label}快捷键`}
                disabled={!shortcutsEnabled || !enabled}
                onClick={() => { setShortcutNotice(''); setRecording(capturing ? null : action.id); }}
              >{capturing ? '按下新按键…' : <kbd>{enabled ? formatBinding(binding) : '已停用'}</kbd>}</button>
              {customized && <button type="button" className="shortcut-reset" aria-label={`恢复${action.label}默认快捷键`} title="恢复默认按键" onClick={() => setBinding(action.id, null)}><RotateCcw size={12} /></button>}
              <button type="button" role="switch" aria-checked={enabled} aria-label={`${action.label}快捷键开关`} className={`toggle ${enabled ? 'on' : ''}`} onClick={() => setBinding(action.id, enabled ? '' : null)}><i /></button>
            </div>;
          })}
        </div>
        {shortcutNotice && <p className="field-help shortcut-notice">{shortcutNotice}</p>}
        <div className="shortcut-tip"><Command size={16} /><span>{isMacPlatform() ? '⌘ 为 Command，⌃ 为 Control，⇧ 为 Shift。' : '在 Windows 和 Linux 上使用 Ctrl 代替 ⌘。'}</span></div>
      </SettingsSection>
    </>}

    {category === 'data' && <>
      <SettingsSection icon={Type} title="配置文件目录" detail="配置、加密凭据和录制文件保存在此目录。">
        <div className="config-directory"><code>{configDir || '正在读取…'}</code><button className="button secondary" onClick={() => void backend.openConfigDirectory()}>打开目录</button><button className="button secondary" onClick={() => void backend.pickFolder('选择新的配置目录').then(async (path) => { if (!path) return; try { const next = await backend.setConfigDirectory(path); setConfigDir(next); setConfigMessage(`配置已迁移到 ${next}`); } catch (reason) { setConfigMessage(`迁移失败：${String(reason)}`); } })}>更改并迁移目录</button></div>
        {configMessage && <p className="field-help">{configMessage}</p>}
      </SettingsSection>
      <SettingsSection icon={Upload} title="数据管理" detail="导入和导出统一放在偏好设置中。">
        <div className="settings-data-actions"><button className="button secondary" onClick={onImport}><Upload size={15} />导入配置</button><button className="button secondary" onClick={onExport}><Download size={15} />导出配置</button></div>
        <div className="lucasterm-settings-export-option"><PreferenceToggle label="导出时询问位置" detail="关闭后自动保存到系统“下载”目录。" value={preferences.exportAskPath} onChange={(value) => set('exportAskPath', value)} /></div>
      </SettingsSection>
      <SettingsSection icon={Check} title="密码安全" detail="已保存密码始终使用 AES-GCM 加密，不会明文落盘。">
        <PreferenceToggle label="保存连接密码" detail="关闭后，保存连接时会删除该配置已保存的密码和密钥口令。" value={preferences.rememberPasswords} onChange={(value) => set('rememberPasswords', value)} />
      </SettingsSection>
    </>}
  </>;
}
