import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyCommandEdit, applyCommandRename, autoCommandName, commandMenuActions } from './components/CommandDock';
import type { SavedCommand } from './types';

const commands: SavedCommand[] = [
  { id: 'a', name: 'tail -f app.log', command: 'tail -f app.log' },
  { id: 'b', name: '看日志', command: 'journalctl -u nginx -f' },
];

describe('saved command right-click menu', () => {
  it('offers edit, rename and delete', () => {
    expect(commandMenuActions()).toEqual(['edit', 'rename', 'delete']);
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

  it('renames without touching the command text', () => {
    const next = applyCommandRename(commands, 'a', '应用日志');
    expect(next[0]).toEqual({ id: 'a', name: '应用日志', command: 'tail -f app.log' });
    expect(next[1]).toEqual(commands[1]);
  });

  it('derives bounded default labels from the command text', () => {
    expect(autoCommandName('  ls   -la   /var/log   extra tokens here ')).toBe('ls -la /var/log extra');
    expect(autoCommandName('x'.repeat(80)).length).toBeLessThanOrEqual(32);
  });

  it('wires chip context menus, an inline editor and a rename dialog', () => {
    const source = readFileSync(new URL('./components/CommandDock.tsx', import.meta.url), 'utf8');
    expect(source).toContain('onContextMenu={(event) => showMenu(event, item)}');
    expect(source).toContain('menu-dismiss');
    expect(source).toContain('编辑命令');
    expect(source).toContain('重命名');
    expect(source).toContain('保存修改');
    expect(source).toContain('applyCommandEdit(savedCommands, editingId, command)');
    expect(source).toContain('applyCommandRename(savedCommands, renaming.id, name)');
  });
});
