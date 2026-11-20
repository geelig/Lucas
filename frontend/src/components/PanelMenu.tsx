import { useEffect, useRef, type ComponentType } from 'react';
import { Activity, ArrowLeftRight, Check, FolderOpen, History, PanelLeft, Send, SquareTerminal } from 'lucide-react';

interface PanelMenuProps {
  resourceOpen: boolean;
  fileOpen: boolean;
  sidebarOpen: boolean;
  onToggleResource: () => void;
  onToggleFile: () => void;
  onToggleSessions: () => void;
  onHistory: () => void;
  onSender: () => void;
  onShell: () => void;
  onTransfers: () => void;
  onClose: () => void;
}

interface PanelMenuItemProps {
  label: string;
  icon: ComponentType<{ size?: number }>;
  onSelect: () => void;
  checked?: boolean;
}

function PanelMenuItem({ label, icon: Icon, onSelect, checked }: PanelMenuItemProps) {
  const toggle = checked !== undefined;
  return <button
    type="button"
    className={`panel-menu-item${checked ? ' panel-menu-item-checked' : ''}`}
    role={toggle ? 'menuitemcheckbox' : 'menuitem'}
    aria-checked={toggle ? checked : undefined}
    onClick={onSelect}
  >
    <span className="panel-menu-check" aria-hidden="true">{checked && <Check size={14} />}</span>
    <span className="panel-menu-icon"><Icon size={16} /></span>
    <span className="panel-menu-label">{label}</span>
  </button>;
}

export function PanelMenu(props: PanelMenuProps) {
  const menu = useRef<HTMLDivElement>(null);
  const { onClose } = props;
  useEffect(() => {
    const items = () => Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('.panel-menu-item') ?? []);
    items()[0]?.focus();
    const keydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onClose();
        return;
      }
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
      const buttons = items();
      if (!buttons.length) return;
      event.preventDefault();
      const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
      const next = event.key === 'Home' ? 0
        : event.key === 'End' ? buttons.length - 1
          : event.key === 'ArrowDown' ? (current + 1 + buttons.length) % buttons.length
            : (current - 1 + buttons.length) % buttons.length;
      buttons[next]?.focus();
    };
    document.addEventListener('keydown', keydown, true);
    return () => document.removeEventListener('keydown', keydown, true);
  }, [onClose]);

  const run = (action: () => void) => {
    action();
    onClose();
  };

  return <div className="panel-menu-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="panel-menu" role="menu" aria-label="窗口面板" ref={menu}>
      <div className="panel-menu-heading">窗格</div>
      <PanelMenuItem label="资源管理器" icon={Activity} checked={props.resourceOpen} onSelect={() => run(props.onToggleResource)} />
      <PanelMenuItem label="文件管理器" icon={FolderOpen} checked={props.fileOpen} onSelect={() => run(props.onToggleFile)} />
      <PanelMenuItem label="会话" icon={PanelLeft} checked={props.sidebarOpen} onSelect={() => run(props.onToggleSessions)} />
      <div className="panel-menu-separator" role="separator" />
      <PanelMenuItem label="历史命令" icon={History} onSelect={() => run(props.onHistory)} />
      <PanelMenuItem label="批量发送" icon={Send} onSelect={() => run(props.onSender)} />
      <PanelMenuItem label="本地 Shell" icon={SquareTerminal} onSelect={() => run(props.onShell)} />
      <PanelMenuItem label="传输记录" icon={ArrowLeftRight} onSelect={() => run(props.onTransfers)} />
    </div>
  </div>;
}
