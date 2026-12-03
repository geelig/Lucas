import { useState } from 'react';
import { ChevronDown, Edit3, Pencil, Plus, Send, SquareTerminal, Trash2, X } from 'lucide-react';
import type { SavedCommand } from '../types';
import { uid } from '../utils';
import { Modal } from './UI';

export type CommandMenuAction = 'edit' | 'rename' | 'delete';

export function commandMenuActions(): CommandMenuAction[] { return ['edit', 'rename', 'delete']; }

/** Default chip label derived from the command text. */
export function autoCommandName(command: string): string {
  return command.trim().split(/\s+/).slice(0, 4).join(' ').slice(0, 32);
}

/** Edit a saved command in place; auto-generated labels follow the new text. */
export function applyCommandEdit(commands: SavedCommand[], id: string, command: string): SavedCommand[] {
  return commands.map((item) => item.id === id
    ? { ...item, command, name: item.name === autoCommandName(item.command) ? autoCommandName(command) : item.name }
    : item);
}

/** Rename a saved command without touching the command text. */
export function applyCommandRename(commands: SavedCommand[], id: string, name: string): SavedCommand[] {
  return commands.map((item) => (item.id === id ? { ...item, name } : item));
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
  const [editingId, setEditingId] = useState<string | undefined>(undefined);
  const [menu, setMenu] = useState<{ x: number; y: number; item: SavedCommand } | undefined>(undefined);
  const [renaming, setRenaming] = useState<SavedCommand | undefined>(undefined);
  const [renameValue, setRenameValue] = useState('');

  const closeEditor = () => { setEditing(false); setEditingId(undefined); setValue(''); };
  const showMenu = (event: React.MouseEvent, item: SavedCommand) => {
    event.preventDefault(); event.stopPropagation();
    setMenu({ x: Math.min(event.clientX, window.innerWidth - 215), y: Math.min(event.clientY, window.innerHeight - 160), item });
  };
  const runMenuAction = (action: CommandMenuAction, item: SavedCommand) => {
    setMenu(undefined);
    if (action === 'edit') { setValue(item.command); setEditingId(item.id); setEditing(true); }
    if (action === 'rename') { setRenameValue(item.name); setRenaming(item); }
    if (action === 'delete') onSavedChange(savedCommands.filter((command) => command.id !== item.id));
  };
  const confirmRename = () => {
    const name = renameValue.trim();
    if (!renaming || !name) return;
    onSavedChange(applyCommandRename(savedCommands, renaming.id, name));
    setRenaming(undefined);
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
    if (editingId) onSavedChange(applyCommandEdit(savedCommands, editingId, command));
    else onSavedChange([...savedCommands, { id: uid(), name: autoCommandName(command), command }]);
    closeEditor();
  };

  return <div className="command-strip" aria-label="常用命令工具条">
    <style>{styles}</style>
    <SquareTerminal size={13} className="command-strip-icon" />
    {editing ? <div className="command-editor">
      <input autoFocus aria-label="常用命令输入" value={value} onChange={(event) => setValue(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); void send(); } if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') { event.preventDefault(); save(); } if (event.key === 'Escape') closeEditor(); }} placeholder={editingId ? '修改命令，⌘S 或点击保存生效' : '输入命令，回车发送，点击保存加入常用命令'} spellCheck={false} />
      <button className="command-strip-action primary" disabled={busy || !value.trim()} onClick={() => void send()}><Send size={11} />发送</button>
      <button className="command-strip-action" disabled={!value.trim()} onClick={save}><Plus size={11} />{editingId ? '保存修改' : '保存'}</button>
      <button className="command-strip-add" aria-label="取消编辑命令" onClick={closeEditor}><X size={12} /></button>
    </div> : <>
      {savedCommands.length ? <div className="command-strip-chips">{savedCommands.map((item) => <span className="command-chip" key={item.id} onContextMenu={(event) => showMenu(event, item)}><button title={`${item.command}\n右键可编辑、重命名`} onClick={() => void onSend(item.command)}>{item.name}</button><button className="command-chip-delete" aria-label={`删除常用命令 ${item.name}`} onClick={() => onSavedChange(savedCommands.filter((command) => command.id !== item.id))}><X size={10} /></button></span>)}</div> : <span className="command-strip-empty">常用命令为空，点击 + 添加；单击发送，右键编辑或重命名</span>}
      <button className="command-strip-add" aria-label="添加常用命令" title="添加常用命令" onClick={() => { setEditingId(undefined); setValue(''); setEditing(true); }}><Plus size={13} /></button>
    </>}
    <button className="command-strip-close" aria-label="收起常用命令" title="收起后单击终端工具栏的命令按钮即可恢复" onClick={onCollapse}><ChevronDown size={14} /></button>
    {menu && <><button className="menu-dismiss" aria-label="关闭菜单" onClick={() => setMenu(undefined)} onContextMenu={(event) => { event.preventDefault(); setMenu(undefined); }} /><div className="context-menu" style={{ left: menu.x, top: menu.y }}>
      <button onClick={() => runMenuAction('edit', menu.item)}><Pencil size={15} />编辑命令</button>
      <button onClick={() => runMenuAction('rename', menu.item)}><Edit3 size={15} />重命名</button>
      <div className="menu-separator" />
      <button className="danger-text" onClick={() => runMenuAction('delete', menu.item)}><Trash2 size={15} />删除</button>
    </div></>}
    {renaming && <Modal title="重命名常用命令" subtitle="只修改显示名称，命令内容保持不变。" onClose={() => setRenaming(undefined)} size="small" footer={<><button className="button secondary" onClick={() => setRenaming(undefined)}>取消</button><button className="button primary" disabled={!renameValue.trim()} onClick={confirmRename}>保存</button></>}>
      <div className="form-grid single"><label className="field"><span>名称</span><input autoFocus value={renameValue} onChange={(event) => setRenameValue(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); confirmRename(); } }} placeholder="常用命令名称" /></label></div>
    </Modal>}
  </div>;
}
