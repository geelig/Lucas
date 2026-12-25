import { describe, expect, it } from 'vitest';
import { colorizeSyntaxText, genericSyntaxSpans, shellPrompt } from './terminalSyntax';
import { colorizePlainLine } from './terminalSemantic';
import { colorForRole, load, type CustomAppearance } from './appearance';

const texts = (text: string) => genericSyntaxSpans(text).map((span) => ({ ...span, value: text.slice(span.start, span.end) }));
const fg = (role: keyof CustomAppearance, value: string) => {
  const hex = colorForRole(role, load());
  const rgb = [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16)).join(';');
  return '\x1b[38;2;' + rgb + 'm' + value;
};

describe('general terminal syntax colors', () => {
  it.each(['[root@host nginx-1.2]# ', 'root@host:~/path# ', 'lucasterm@bogon ~ % '])('recognizes %s and unknown commands without consuming brackets', (prompt) => {
    const text = prompt + 'custom-tool --help && another-tool';
    expect(shellPrompt(text)?.end).toBe(prompt.length);
    expect(texts(text)).toEqual(expect.arrayContaining([
      expect.objectContaining({ role: 'promptUser' }),
      expect.objectContaining({ role: 'promptHost' }),
      expect.objectContaining({ role: 'promptPath' }),
      expect.objectContaining({ value: 'custom-tool', role: 'command' }),
      expect.objectContaining({ value: 'another-tool', role: 'command' }),
    ]));
    expect(colorizeSyntaxText(text).replace(/\x1b\[[0-9;]*m/g, '')).toBe(text);
  });

  it('does not treat email addresses and prose as shell prompts', () => {
    expect(shellPrompt('admin@example.com has 50% quota')).toBeUndefined();
    expect(texts('admin@example.com has 50% quota').some((span) => span.role.startsWith('prompt'))).toBe(false);
  });
  it('colors commands, options and paths without coloring every word', () => {
    const spans = texts('git status --short /var/log');
    expect(spans).toEqual(expect.arrayContaining([
      expect.objectContaining({ value: 'git', role: 'command' }),
      expect.objectContaining({ value: '--short', role: 'option' }),
      expect.objectContaining({ value: '/var/log', role: 'path' }),
    ]));
  });

  it('colors errors, warnings, success, addresses and measurements', () => {
    const spans = texts('ERROR failed 172.31.16.46:22355 98 Bytes 12.5%');
    expect(spans).toEqual(expect.arrayContaining([
      expect.objectContaining({ value: 'ERROR', role: 'error' }),
      expect.objectContaining({ value: '172.31.16.46:22355', role: 'info' }),
      expect.objectContaining({ value: '98', role: 'number' }),
      expect.objectContaining({ value: '12.5%', role: 'number' }),
    ]));
  });

  it('colors JSON keys, string values, booleans and counts', () => {
    const spans = texts('{"status":"ok","ready":true,"count":3}');
    expect(spans).toEqual(expect.arrayContaining([
      expect.objectContaining({ value: '"status"', role: 'property' }),
      expect.objectContaining({ value: '"ok"', role: 'string' }),
      expect.objectContaining({ value: 'true', role: 'constant' }),
      expect.objectContaining({ value: '3', role: 'number' }),
    ]));
  });

  it('colors environment keys, variables, operators and shell comments separately', () => {
    const spans = texts('export RETRIES=3 && echo ${USER} # note');
    expect(spans).toEqual(expect.arrayContaining([
      expect.objectContaining({ value: 'RETRIES', role: 'property' }),
      expect.objectContaining({ value: '3', role: 'number' }),
      expect.objectContaining({ value: '&&', role: 'operator' }),
      expect.objectContaining({ value: 'echo', role: 'command' }),
      expect.objectContaining({ value: '${USER}', role: 'variable' }),
      expect.objectContaining({ value: '# note', role: 'comment' }),
    ]));
  });

  it('emits ANSI colors for general commands', () => {
    expect(colorizeSyntaxText('git status --short')).toContain(fg('command', 'git'));
    expect(colorizeSyntaxText('git status --short')).toContain(fg('option', '--short'));
  });

  it('colors commands after shell prompts and command separators', () => {
    const spans = texts('[renew@beifen ~]$ sudo systemctl status nginx && tail -f /var/log/nginx.log');
    expect(spans).toEqual(expect.arrayContaining([
      expect.objectContaining({ value: 'sudo', role: 'command' }),
      expect.objectContaining({ value: 'systemctl', role: 'command' }),
      expect.objectContaining({ value: 'tail', role: 'command' }),
      expect.objectContaining({ value: '/var/log/nginx.log', role: 'path' }),
    ]));
  });

  it('recolors reset-only output but preserves meaningful server colors', () => {
    expect(colorizePlainLine('\x1b[0mgit status --short')).toContain(fg('command', 'git'));
    expect(colorizePlainLine('\x1b[31malready\x1b[0m')).toBe('\x1b[31malready\x1b[0m');
  });
});
