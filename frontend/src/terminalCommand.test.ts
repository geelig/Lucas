import { describe, expect, it } from 'vitest';
import { Terminal } from '@xterm/xterm';
import { echoedTerminalCommand } from './terminalCommand';

const write = (terminal: Terminal, data: string) => new Promise<void>((resolve) => terminal.write(data, resolve));

describe('echoed terminal command', () => {
  it('reads the shell-echoed command instead of the locally simulated input', async () => {
    const terminal = new Terminal({ cols: 100, rows: 10 });
    await write(terminal, '[root@qibaidu-sys ~]# cd /app/');
    expect(echoedTerminalCommand(terminal)).toBe('cd /app/');
    terminal.dispose();
  });

  it('uses the latest prompt and supports a zsh marker prefix', async () => {
    const terminal = new Terminal({ cols: 100, rows: 10 });
    await write(terminal, '[root@host ~]# ll\r\n- [root@host app]# cd www/html/trace');
    expect(echoedTerminalCommand(terminal)).toBe('cd www/html/trace');
    terminal.dispose();
  });
});
