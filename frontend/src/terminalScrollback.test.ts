import { describe, expect, it } from 'vitest';
import { Terminal } from '@xterm/xterm';
import { installScrollbackPreserver } from './terminalScrollback';

const write = (terminal: Terminal, data: string) => new Promise<void>((resolve) => terminal.write(data, resolve));

const setup = (options: { rows?: number; scrollback?: number; enabled?: boolean } = {}) => {
  const terminal = new Terminal({ allowProposedApi: true, cols: 80, rows: options.rows ?? 12, scrollback: options.scrollback ?? 100 });
  const disposable = installScrollbackPreserver(terminal, () => options.enabled ?? true);
  return { terminal, disposable };
};

const lineText = (terminal: Terminal, row: number) => terminal.buffer.active.getLine(row)?.translateToString(true) ?? '';

describe('clear keeps scrollback history', () => {
  it('preserves history through the ncurses clear sequence and homes the cursor', async () => {
    const { terminal } = setup();
    const output = Array.from({ length: 30 }, (_, i) => `line-${i + 1}`).join('\r\n') + '\r\n';
    await write(terminal, output);
    const baseBefore = terminal.buffer.active.baseY;
    expect(baseBefore).toBeGreaterThan(0);
    await write(terminal, '\x1b[H\x1b[2J\x1b[3J');
    const buffer = terminal.buffer.active;
    expect(buffer.baseY).toBe(30);
    expect(buffer.viewportY).toBe(buffer.baseY);
    expect(buffer.cursorX).toBe(0);
    expect(buffer.cursorY).toBe(0);
    expect(lineText(terminal, 0)).toBe('line-1');
    expect(lineText(terminal, 29)).toBe('line-30');
    expect(lineText(terminal, buffer.baseY)).toBe('');
  });

  it('keeps the screen and cursor untouched for a bare ED3', async () => {
    const { terminal } = setup();
    await write(terminal, 'alpha\r\nbeta\r\ngamma');
    await write(terminal, '\x1b[3J');
    const buffer = terminal.buffer.active;
    expect(buffer.baseY).toBe(0);
    expect(lineText(terminal, 0)).toBe('alpha');
    expect(lineText(terminal, 1)).toBe('beta');
    expect(lineText(terminal, 2)).toBe('gamma');
    expect(buffer.cursorX).toBe(5);
    expect(buffer.cursorY).toBe(2);
  });

  it('saves visible rows into history on ED2 without moving the cursor', async () => {
    const { terminal } = setup();
    await write(terminal, Array.from({ length: 25 }, (_, i) => `row-${i + 1}`).join('\r\n') + '\r\n');
    const before = terminal.buffer.active;
    const baseBefore = before.baseY;
    const cursorBefore = before.cursorY;
    await write(terminal, '\x1b[2J');
    const buffer = terminal.buffer.active;
    expect(buffer.baseY).toBe(baseBefore + 11);
    expect(buffer.cursorY).toBe(cursorBefore);
    expect(lineText(terminal, buffer.baseY - 1)).toBe('row-25');
    expect(lineText(terminal, buffer.baseY)).toBe('');
  });

  it('never stacks blank rows when clear runs repeatedly', async () => {
    const { terminal } = setup();
    await write(terminal, Array.from({ length: 20 }, (_, i) => `row-${i}`).join('\r\n') + '\r\n');
    await write(terminal, '\x1b[H\x1b[2J\x1b[3J');
    const lengthAfterFirst = terminal.buffer.active.length;
    const baseAfterFirst = terminal.buffer.active.baseY;
    await write(terminal, '\x1b[H\x1b[2J\x1b[3J');
    expect(terminal.buffer.active.length).toBe(lengthAfterFirst);
    expect(terminal.buffer.active.baseY).toBe(baseAfterFirst);
  });

  it('keeps native deletion when the preference is off', async () => {
    const { terminal } = setup({ enabled: false });
    await write(terminal, Array.from({ length: 30 }, (_, i) => `line-${i}`).join('\r\n') + '\r\n');
    expect(terminal.buffer.active.baseY).toBeGreaterThan(0);
    await write(terminal, '\x1b[H\x1b[2J\x1b[3J');
    expect(terminal.buffer.active.baseY).toBe(0);
  });

  it('falls back to the built-in handler on the alternate screen', async () => {
    const { terminal } = setup();
    await write(terminal, Array.from({ length: 25 }, (_, i) => `history-${i}`).join('\r\n') + '\r\n');
    await write(terminal, '\x1b[?1049h');
    await write(terminal, 'vim-screen');
    await write(terminal, '\x1b[2J\x1b[3J');
    const buffer = terminal.buffer.active;
    expect(buffer.type).toBe('alternate');
    expect(buffer.baseY).toBe(0);
    expect(buffer.length).toBe(terminal.rows);
    // Native ED2 erased the alternate viewport; nothing was pushed anywhere.
    expect(lineText(terminal, 2)).toBe('');
    await write(terminal, '\x1b[?1049l');
    expect(lineText(terminal, 0)).toBe('history-0');
    expect(terminal.buffer.active.baseY).toBeGreaterThan(0);
  });

  it('falls back when a custom scroll region is active', async () => {
    const { terminal } = setup();
    await write(terminal, Array.from({ length: 25 }, (_, i) => `row-${i}`).join('\r\n') + '\r\n');
    const baseBefore = terminal.buffer.active.baseY;
    await write(terminal, '\x1b[2;10r');
    await write(terminal, '\x1b[3J');
    // Native ED3 trims the scrollback; our hook must not interfere.
    expect(terminal.buffer.active.baseY).toBeLessThan(baseBefore);
    await write(terminal, '\x1b[r');
  });

  it('respects the scrollback limit while preserving recent history', async () => {
    const { terminal } = setup({ scrollback: 20 });
    await write(terminal, Array.from({ length: 60 }, (_, i) => `line-${i}`).join('\r\n') + '\r\n');
    await write(terminal, '\x1b[H\x1b[2J\x1b[3J');
    const buffer = terminal.buffer.active;
    expect(buffer.baseY).toBe(20);
    expect(lineText(terminal, 19)).toBe('line-59');
  });

  it('leaves ED0 and ED1 to the built-in handler', async () => {
    const { terminal } = setup();
    await write(terminal, Array.from({ length: 25 }, (_, i) => `row-${i}`).join('\r\n') + '\r\n');
    const baseBefore = terminal.buffer.active.baseY;
    expect(baseBefore).toBeGreaterThan(0);
    await write(terminal, '\x1b[0J\x1b[1J');
    expect(terminal.buffer.active.baseY).toBe(baseBefore);
    expect(lineText(terminal, 0)).toBe('row-0');
  });

  it('stops intercepting after dispose', async () => {
    const { terminal, disposable } = setup();
    await write(terminal, Array.from({ length: 25 }, (_, i) => `row-${i}`).join('\r\n') + '\r\n');
    disposable.dispose();
    await write(terminal, '\x1b[H\x1b[2J\x1b[3J');
    expect(terminal.buffer.active.baseY).toBe(0);
  });
});
