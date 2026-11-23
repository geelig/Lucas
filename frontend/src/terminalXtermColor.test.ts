import { describe, expect, it } from 'vitest';
import { Terminal } from '@xterm/xterm';
import { colorizePlainLine } from './terminalSemantic';
import { LineTimestamp } from './terminalStream';

const waitWrite = (terminal: Terminal, value: string) => new Promise<void>((resolve) => terminal.write(value, resolve));

describe('xterm color buffer', () => {
  it('puts semantic ANSI colors into actual terminal cells', async () => {
    const terminal = new Terminal({ cols: 120, rows: 4 });
    await waitWrite(terminal, colorizePlainLine('drwxrwxr-x 7 renew renew 46 1  29 2021 test'));
    const line = terminal.buffer.active.getLine(0)!;
    expect(line.getCell(0)?.getFgColor()).toBe(0xb267e6); // WindTerm token.debug-token
    terminal.dispose();
  });

  it('actually clears the terminal buffer for clear-screen output', async () => {
    const terminal = new Terminal({ cols: 80, rows: 4 });
    await waitWrite(terminal, 'visible before clear');
    await waitWrite(terminal, colorizePlainLine('\x1b[H\x1b[2J\x1b[3J'));
    expect(terminal.buffer.active.getLine(0)?.translateToString(true)).toBe('');
    terminal.dispose();
  });

  it('renders only the real zsh prompt with its timestamp after split packets', async () => {
    const terminal = new Terminal({ cols: 120, rows: 4 });
    const formatter = new LineTimestamp(() => true, () => new Date('2026-11-20T12:34:56'));
    const bytes = (value: string) => new TextEncoder().encode(value);
    const first = '\x1b[1m\x1b[7m%\x1b[27m\x1b[1m\x1b[0m                                                                                                                       \r \r';
    const second = '\r\x1b[0m\x1b[27m\x1b[24m\x1b[Jhamel@bogon ~ % \x1b[K\x1b[?2004h';
    await waitWrite(terminal, new TextDecoder().decode(formatter.apply(bytes(first))));
    await waitWrite(terminal, new TextDecoder().decode(formatter.apply(bytes(second))));
    expect(terminal.buffer.active.getLine(0)?.translateToString(true).trimEnd()).toBe('[12:34:56] hamel@bogon ~ %');
    expect(terminal.buffer.active.getLine(0)?.getCell(0)?.getFgColor()).toBe(0xf92672);
    terminal.dispose();
  });
});
