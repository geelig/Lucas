import { describe, expect, it } from 'vitest';
import { Terminal } from '@xterm/xterm';
import { blocksFromPrompts, scanPromptBlocks, TerminalOutputFolding } from './terminalFolding';
import { load } from './appearance';

const write = (terminal: Terminal, data: string) => new Promise<void>((resolve) => terminal.write(data, resolve));

describe('prompt block splitting', () => {
  it('groups each prompt with its output and trims trailing blanks', () => {
    const rows = ['[root@host ~]$ ls', 'a.txt', 'b.txt', '', '[root@host ~]$ uptime', ' 10:00 up 3 days', '', ''];
    expect(scanPromptBlocks(rows)).toEqual([
      { start: 0, end: 3, outputRows: 2 },
      { start: 4, end: 6, outputRows: 1 },
    ]);
  });

  it('never starts a block on a wrapped continuation row', () => {
    const rows = ['[root@host ~]$ echo long', '[root@host ~]$ fake-prompt-in-output', 'tail'];
    expect(scanPromptBlocks(rows, [false, true, true])).toEqual([{ start: 0, end: 3, outputRows: 2 }]);
  });

  it('keeps a prompt without output as a zero-output block', () => {
    expect(scanPromptBlocks(['[root@host ~]$ '])).toEqual([{ start: 0, end: 1, outputRows: 0 }]);
  });

  it('bounds trailing blank trimming', () => {
    const blocks = blocksFromPrompts([0], 200, () => true);
    expect(blocks[0].end).toBe(200 - 64);
  });
});

describe('terminal output folding', () => {
  const setup = async (data: string, options: { rows?: number; scrollback?: number } = {}) => {
    const terminal = new Terminal({ allowProposedApi: true, cols: 80, rows: options.rows ?? 12, scrollback: options.scrollback ?? 100 });
    await write(terminal, data);
    const registrations: { x?: number; width?: number; height?: number; layer?: string; row: number; disposed: boolean }[] = [];
    const original = terminal.registerDecoration.bind(terminal);
    terminal.registerDecoration = (opts) => {
      const decoration = original(opts);
      if (decoration) {
        const item = { x: opts.x, width: opts.width, height: opts.height, layer: opts.layer, row: opts.marker.line, disposed: false };
        decoration.onDispose(() => { item.disposed = true; });
        registrations.push(item);
      }
      return decoration;
    };
    return { terminal, registrations };
  };

  const snapshot = (terminal: Terminal) => {
    const buffer = terminal.buffer.active;
    return [buffer.cursorX, buffer.cursorY, buffer.baseY, buffer.viewportY, ...Array.from({ length: buffer.length }, (_, row) => buffer.getLine(row)?.translateToString(true))];
  };

  it('adds a gutter toggle only for prompts with output and never touches the buffer', async () => {
    const { terminal, registrations } = await setup('[root@host ~]$ ls\r\na.txt\r\nb.txt\r\n[root@host ~]$ ');
    const folding = new TerminalOutputFolding(terminal, () => true, load);
    const before = snapshot(terminal);
    folding.update();
    expect(registrations).toEqual([expect.objectContaining({ x: 0, width: 1, layer: 'top', row: 0 })]);
    expect(snapshot(terminal)).toEqual(before);
    folding.dispose();
    expect(terminal.markers).toHaveLength(0);
    terminal.dispose();
  });

  it('collapses output behind a full-width summary and expands again', async () => {
    const { terminal, registrations } = await setup('[root@host ~]$ ls\r\na.txt\r\nb.txt\r\nc.txt\r\n[root@host ~]$ ');
    const folding = new TerminalOutputFolding(terminal, () => true, load);
    folding.update();
    const id = folding.promptAt(0)!;
    expect(id).toBeTypeOf('number');
    folding.toggle(id);
    expect(folding.collapsedCount).toBe(1);
    const fold = registrations.find((item) => item.width === 80 && !item.disposed);
    expect(fold).toEqual(expect.objectContaining({ height: 3, row: 1, layer: 'top' }));
    folding.toggle(id);
    expect(folding.collapsedCount).toBe(0);
    expect(registrations.filter((item) => item.width === 80).every((item) => item.disposed)).toBe(true);
    folding.dispose();
    terminal.dispose();
  });

  it('keeps collapsed state across scrollback trimming via markers', async () => {
    const { terminal } = await setup('filler-0\r\nfiller-1\r\nfiller-2\r\n[root@host ~]$ ls\r\na.txt\r\nb.txt\r\n[root@host ~]$ ', { rows: 4, scrollback: 20 });
    const folding = new TerminalOutputFolding(terminal, () => true, load);
    folding.update();
    const id = folding.promptAt(3)!;
    folding.toggle(id);
    for (let index = 0; index < 20; index += 1) await write(terminal, 'line-' + index + '\r\n');
    folding.update();
    expect(folding.collapsedCount).toBe(1);
    await write(terminal, '[root@host ~]$ echo ok');
    folding.update();
    expect(folding.collapsedCount).toBe(1);
    expect(folding.promptAt(terminal.buffer.active.baseY + terminal.buffer.active.cursorY)).toBeTypeOf('number');
    folding.dispose();
    terminal.dispose();
  });

  it('drops stale prompts when the screen is erased in place', async () => {
    const { terminal } = await setup('[root@host ~]$ ls\r\na.txt\r\nb.txt\r\n[root@host ~]$ ');
    const folding = new TerminalOutputFolding(terminal, () => true, load);
    folding.update();
    const id = folding.promptAt(0)!;
    folding.toggle(id);
    await write(terminal, '\x1b[H\x1b[2J[root@host ~]$ ');
    folding.update();
    expect(folding.collapsedCount).toBe(0);
    expect(folding.promptAt(0)).toBeTypeOf('number');
    folding.dispose();
    terminal.dispose();
  });

  it('stays out of the alternate buffer and restores on return', async () => {
    const { terminal, registrations } = await setup('[root@host ~]$ ls\r\na.txt\r\n[root@host ~]$ ');
    const folding = new TerminalOutputFolding(terminal, () => true, load);
    folding.update();
    expect(folding.active).toBe(true);
    await write(terminal, '\x1b[?1049h');
    folding.update();
    expect(folding.active).toBe(false);
    await write(terminal, '\x1b[?1049l');
    folding.update();
    expect(folding.active).toBe(true);
    expect(registrations.some((item) => item.width === 1 && !item.disposed)).toBe(true);
    folding.dispose();
    terminal.dispose();
  });

  it('registers nothing while disabled and re-registers when enabled', async () => {
    const { terminal, registrations } = await setup('[root@host ~]$ ls\r\na.txt\r\n[root@host ~]$ ');
    let enabled = false;
    const folding = new TerminalOutputFolding(terminal, () => enabled, load);
    folding.update();
    expect(registrations).toHaveLength(0);
    enabled = true;
    folding.update();
    expect(registrations).toEqual([expect.objectContaining({ width: 1 })]);
    folding.dispose();
    terminal.dispose();
  });

  it('re-registers toggles when the palette changes', async () => {
    const { terminal, registrations } = await setup('[root@host ~]$ ls\r\na.txt\r\n[root@host ~]$ ');
    let palette = load();
    const folding = new TerminalOutputFolding(terminal, () => true, () => palette);
    folding.update();
    const count = registrations.length;
    palette = { ...palette, muted: '#123456' };
    folding.update();
    expect(registrations.slice(0, count).every((item) => item.disposed)).toBe(true);
    expect(registrations.length).toBeGreaterThan(count);
    folding.dispose();
    terminal.dispose();
  });

  it('never covers the live cursor row of a running command', async () => {
    const { terminal, registrations } = await setup('[root@host ~]$ tail -f log\r\nline-1\r\nline-2\r\npartial');
    const folding = new TerminalOutputFolding(terminal, () => true, load);
    folding.update();
    const id = folding.promptAt(0)!;
    folding.toggle(id);
    const fold = registrations.find((item) => item.width === 80 && !item.disposed);
    expect(fold).toEqual(expect.objectContaining({ height: 2, row: 1 }));
    folding.dispose();
    terminal.dispose();
  });
});
