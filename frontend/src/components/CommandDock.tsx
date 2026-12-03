import { useState } from 'react';
import { ChevronDown, Pencil, Plus, Send, SquareTerminal, Trash2, X } from 'lucide-react';
import type { SavedCommand } from '../types';
import { uid } from '../utils';
import { Modal } from './UI';

export type CommandMenuAction = 'edit' | 'delete';

export function commandMenuActions(): CommandMenuAction[] { return ['edit', 'delete']; }

/** Default chip label derived from the command text. */
export function autoCommandName(command: string): string {
  return command.trim().split(/\s+/).slice(0, 4).join(' ').slice(0, 32);
}

/** Edit a saved command and its label together; an empty label falls back to the command text. */
export function applyCommandEdit(commands: SavedCommand[], id: string, command: string, name?: string): SavedCommand[] {
  return commands.map((item) => {
    if (item.id !== id) return item;
    const label = name !== undefined
      ? (name.trim() || autoCommandName(command))
      : (item.name === autoCommandName(item.command) ? autoCommandName(command) : item.name);
    return { ...item, command, name: label };
  });
}

const styles = `
.command-strip { flex: none; display: flex; align-items: center; gap: 7px; height: 36px; padding: 0 10px; border-top: 1px solid var(--line); background: color-mix(in srgb, var(--surface-2) 35%, var(--surface)); }
.command-strip-icon { flex: none; color: var(--faint); }
.command-strip-chips { display: flex; flex: 1; align-items: center; gap: 6px; min-width: 0; overflow-x: auto; scrollbar-width: none; }
.command-strip-chips::-webkit-scrollbar { display: none; }
.command-strip-empty { flex: 1; color: var(--faint); font-size: 11px; line-height: 16px; }
.command-chip { display: inline-flex; flex: none; align-items: center; height: 24px; border: 1px solid transparent; border-radius: 7px; background: var(--surface-3); transition: background .12s ease; }
.command-chip:hover { background: var(--hover); }
.command-chip > button { height: 22px; padding: 0 5px 0 10px; border: 0; color: var(--text); background: transparent; font-size: 11px; line-height: 16px; font-family: var(--font-mono, ui-monospace, monospace); }
.command-chip > button:first-child { max-width: 220px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.command-chip-delete { display: grid; place-items: center; width: 18px; padding: 0 !important; margin-right: 3px; border-radius: 5px; color: var(--faint) !important; opacity: 0; }
.command-chip:hover .command-chip-delete, .command-chip:focus-within .command-chip-delete { opacity: 1; }
.command-chip-delete:hover { color: var(--danger) !important; background: color-mix(in srgb, var(--danger) 16%, transparent); }
.command-strip-add, .command-strip-close { display: grid; flex: none; place-items: center; width: 24px; height: 24px; border: 0; border-radius: 6px; color: var(--faint); background: transparent; }
.command-strip-add:hover, .command-strip-close:hover { color: var(--text); background: var(--hover); }
.command-editor { display: flex; flex: 1; align-items: center; gap: 6px; min-width: 0; }
.command-editor input { flex: 1; min-width: 0; height: 24px; padding: 0 9px; border: 1px solid var(--line); border-radius: 7px; background: var(--inset); color: var(--text); font-size: 11px; line-height: 16px; font-family: var(--font-mono, ui-monospace, monospace); }
.command-strip-action { display: inline-flex; flex: none; align-items: center; gap: 4px; height: 24px; padding: 0 10px; border: 1px solid var(--line); border-radius: 7px; color: var(--text); background: var(--surface-2); font-size: 11px; line-height: 16px; }
.command-strip-action:hover { background: var(--hover); }
.command-strip-action.primary { color: #fff; background: var(--accent); border-color: transparent; }
.command-strip-action:disabled { opacity: .45; }
`;

export function CommandDock({ savedCommands, onSavedChange, onSend, onCollapse }: {
  savedCommands: SavedCommand[]; onSavedChange: (value: SavedCommand[]) => void;
  onSend: (command: string) => Promise<boolean>; onCollapse: () => void;
}) {
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [menu, setMenu] = useState<{ x: number; y: number; item: SavedCommand } | undefined>(undefined);
  const [editingItem, setEditingItem] = useState<SavedCommand | undefined>(undefined);
  const [editName, setEditName] = useState('');
  const [editCommand, setEditCommand] = useState('');

  const closeEditor = () => { setEditing(false); setValue(''); };
  const showMenu = (event: React.MouseEvent, item: SavedCommand) => {
    event.preventDefault(); event.stopPropagation();
    setMenu({ x: Math.min(event.clientX, window.innerWidth - 215), y: Math.min(event.clientY, window.innerHeight - 160), item });
  };
  const runMenuAction = (action: CommandMenuAction, item: SavedCommand) => {
    setMenu(undefined);
    if (action === 'edit') { setEditName(item.name); setEditCommand(item.command); setEditingItem(item); }
    if (action === 'delete') onSavedChange(savedCommands.filter((command) => command.id !== item.id));
  };
  const confirmEdit = () => {
    const command = editCommand.trim();
    if (!editingItem || !command) return;
    onSavedChange(applyCommandEdit(savedCommands, editingItem.id, command, editName));
    setEditingItem(undefined);
  };

  const send = async () => {
    const command = value.trim();
    if (!command || busy) return;
    setBusy(true);
    try { if (await onSend(command)) closeEditor(); } finally { setBusy(false); }
  };
  const save = () => {
    const command = value.trim();
    if (!command) return;
    onSavedChange([...savedCommands, { id: uid(), name: autoCommandName(command), command }]);
    closeEditor();
  };

  return <div className="command-strip" aria-label="常用命令工具条">
    <style>{styles}</style>
    <SquareTerminal size={13} className="command-strip-icon" />
    {editing ? <div className="command-editor">
      <input autoFocus aria-label="常用命令输入" value={value} onChange={(event) => setValue(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); void send(); } if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') { event.preventDefault(); save(); } if (event.key === 'Escape') closeEditor(); }} placeholder="输入命令，回车发送，点击保存加入常用命令" spellCheck={false} />
      <button className="command-strip-action primary" disabled={busy || !value.trim()} onClick={() => void send()}><Send size={11} />发送</button>
      <button className="command-strip-action" disabled={!value.trim()} onClick={save}><Plus size={11} />保存</button>
      <button className="command-strip-add" aria-label="取消编辑命令" onClick={closeEditor}><X size={12} /></button>
    </div> : <>
      {savedCommands.length ? <div className="command-strip-chips">{savedCommands.map((item) => <span className="command-chip" key={item.id} onContextMenu={(event) => showMenu(event, item)}><button title={`${item.command}\n右键可编辑名称与命令`} onClick={() => void onSend(item.command)}>{item.name}</button><button className="command-chip-delete" aria-label={`删除常用命令 ${item.name}`} onClick={() => onSavedChange(savedCommands.filter((command) => command.id !== item.id))}><X size={10} /></button></span>)}</div> : <span className="command-strip-empty">常用命令为空，点击 + 添加；单击发送，右键编辑</span>}
      <button className="command-strip-add" aria-label="添加常用命令" title="添加常用命令" onClick={() => { setValue(''); setEditing(true); }}><Plus size={13} /></button>
    </>}
    <button className="command-strip-close" aria-label="收起常用命令" title="收起后单击终端工具栏的命令按钮即可恢复" onClick={onCollapse}><ChevronDown size={14} /></button>
    {menu && <><button className="menu-dismiss" aria-label="关闭菜单" onClick={() => setMenu(undefined)} onContextMenu={(event) => { event.preventDefault(); setMenu(undefined); }} /><div className="context-menu" style={{ left: menu.x, top: menu.y }}>
      <button onClick={() => runMenuAction('edit', menu.item)}><Pencil size={15} />编辑命令</button>
      <div className="menu-separator" />
      <button className="danger-text" onClick={() => runMenuAction('delete', menu.item)}><Trash2 size={15} />删除</button>
    </div></>}
    {editingItem && <Modal title="编辑常用命令" subtitle="同时修改显示名称与命令内容，名称留空则按命令自动生成。" onClose={() => setEditingItem(undefined)} size="small" footer={<><button className="button secondary" onClick={() => setEditingItem(undefined)}>取消</button><button className="button primary" disabled={!editCommand.trim()} onClick={confirmEdit}>保存</button></>}>
      <div className="form-grid single">
        <label className="field"><span>名称</span><input autoFocus value={editName} onChange={(event) => setEditName(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); confirmEdit(); } }} placeholder="留空则按命令自动生成" /></label>
        <label className="field"><span>命令</span><input value={editCommand} onChange={(event) => setEditCommand(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); confirmEdit(); } }} placeholder="命令内容" spellCheck={false} style={{ fontFamily: 'var(--font-mono, ui-monospace, monospace)' }} /></label>
      </div>
    </Modal>}
  </div>;
}
