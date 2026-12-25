import type { Terminal } from '@xterm/xterm';
import { shellPrompt } from './terminalSyntax';

/** Return the final command echoed by the shell, after all readline editing. */
export function echoedTerminalCommand(terminal: Terminal): string {
  const buffer = terminal.buffer.active;
  const current = buffer.baseY + buffer.cursorY;
  for (let row = current; row >= Math.max(0, current - 10); row -= 1) {
    const raw = buffer.getLine(row)?.translateToString(true).trimEnd() ?? '';
    const text = raw.replace(/^\s*-\s+(?=\[?\w)/, '');
    const prompt = shellPrompt(text);
    if (prompt) return text.slice(prompt.end).trim();
  }
  return '';
}
