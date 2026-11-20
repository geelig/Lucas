import { describe, expect, it } from 'vitest';
import { Terminal } from '@xterm/xterm';
import { colorizePlainLine } from './terminalSemantic';

const waitWrite = (terminal: Terminal, value: string) => new Promise<void>((resolve) => terminal.write(value, resolve));

describe('xterm color buffer', () => {
  it('puts semantic ANSI colors into actual terminal cells', async () => {
    const terminal = new Terminal({ cols: 120, rows: 4 });
    await waitWrite(terminal, colorizePlainLine('drwxrwxr-x 7 renew renew 46 1  29 2021 test'));
    const line = terminal.buffer.active.getLine(0)!;
    expect(line.getCell(0)?.getFgColor()).toBe(0x819aff); // explicit RGB directory blue
    terminal.dispose();
  });

  it('actually clears the terminal buffer for clear-screen output', async () => {
    const terminal = new Terminal({ cols: 80, rows: 4 });
    await waitWrite(terminal, 'visible before clear');
    await waitWrite(terminal, colorizePlainLine('\x1b[H\x1b[2J\x1b[3J'));
    expect(terminal.buffer.active.getLine(0)?.translateToString(true)).toBe('');
    terminal.dispose();
  });
});
