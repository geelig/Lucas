import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyCommandEdit, autoCommandName, commandMenuActions } from './components/CommandDock';
import type { SavedCommand } from './types';

const commands: SavedCommand[] = [
  { id: 'a', name: 'tail -f app.log', command: 'tail -f app.log' },
  { id: 'b', name: '看日志', command: 'journalctl -u nginx -f' },
];

describe('saved command right-click menu', () => {
  it('offers edit and delete only', () => {
    expect(commandMenuActions()).toEqual(['edit', 'delete']);
  });

  it('edits the command in place and refreshes auto-generated labels', () => {
    const next = applyCommandEdit(commands, 'a', 'tail -n 200 app.log');
    expect(next[0]).toEqual({ id: 'a', name: 'tail -n 200 app.log', command: 'tail -n 200 app.log' });
    expect(next[1]).toEqual(commands[1]);
  });

  it('keeps a custom label when the command text is edited', () => {
    const next = applyCommandEdit(commands, 'b', 'journalctl -u redis -f');
    expect(next[1]).toEqual({ id: 'b', name: '看日志', command: 'journalctl -u redis -f' });
  });

  it('edits the label and the command together', () => {
    const next = applyCommandEdit(commands, 'a', 'tail -n 200 app.log', '应用日志');
    expect(next[0]).toEqual({ id: 'a', name: '应用日志', command: 'tail -n 200 app.log' });
    expect(next[1]).toEqual(commands[1]);
  });

  it('falls back to an auto label when the edited name is blank', () => {
    const next = applyCommandEdit(commands, 'b', 'uptime', '   ');
    expect(next[1]).toEqual({ id: 'b', name: 'uptime', command: 'uptime' });
  });

  it('derives bounded default labels from the command text', () => {
    expect(autoCommandName('  ls   -la   /var/log   extra tokens here ')).toBe('ls -la /var/log extra');
    expect(autoCommandName('x'.repeat(80)).length).toBeLessThanOrEqual(32);
  });

  it('wires chip context menus, an inline add editor and a combined edit dialog', () => {
    const source = readFileSync(new URL('./components/CommandDock.tsx', import.meta.url), 'utf8');
    expect(source).toContain('onContextMenu={(event) => showMenu(event, item)}');
    expect(source).toContain('menu-dismiss');
    expect(source).toContain('编辑命令');
    expect(source).toContain('编辑常用命令');
    expect(source).toContain('applyCommandEdit(savedCommands, editingItem.id, command, editName)');
    expect(source).not.toContain('重命名');
    expect(source).not.toContain('applyCommandRename');
  });

  it('deletes chips only via the right-click menu and toggles with one arrow', () => {
    const source = readFileSync(new URL('./components/CommandDock.tsx', import.meta.url), 'utf8');
    expect(source).not.toContain('command-chip-delete');
    expect(source).toContain("runMenuAction('delete', menu.item)");
    expect(source).toContain("collapsed ? '展开常用命令' : '收起常用命令'");
    expect(source).toContain('collapsed ? <ChevronUp size={14} /> : <ChevronDown size={14} />');
  });
});
