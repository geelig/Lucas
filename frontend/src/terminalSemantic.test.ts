import { describe, expect, it } from 'vitest';
import { colorizePlainLine, SemanticTerminalStream } from './terminalSemantic';

const bytes = (value: string) => new TextEncoder().encode(value);

describe('semantic terminal colors', () => {
  it('colors uncoloured ls permissions, owners, sizes, dates and names', () => {
    const result = colorizePlainLine('drwxrwxr-x 7 renew renew 46 1月  29 2021 test');
    expect(result).toContain('\x1b[38;2;178;103;230md');
    expect(result).toContain('\x1b[38;2;166;226;46mrenew');
    expect(result).toContain('\x1b[38;2;174;129;255m46');
    expect(result).toContain('\x1b[38;2;102;217;239mtest');
  });

  it('colors prompts and preserves existing ANSI', () => {
    expect(colorizePlainLine('[renew@beifen ~]$ ')).toContain('\x1b[38;2;166;226;46mrenew');
    const existing = '\x1b[31malready\x1b[0m';
    expect(colorizePlainLine(existing)).toBe(existing);
  });

  it('accepts numeric months from non-Chinese locales', () => {
    expect(colorizePlainLine('-rw-r--r-- 1 root root 394 11  10 2021 l.pub')).toContain('\x1b[38;2;166;226;46m-');
  });

  it('uses the exact WindTerm read, write and execute permission colors', () => {
    const result = colorizePlainLine('-rwxrwxr-x 1 root root 394 11  10 2021 l.pub');
    expect(result).toContain('\x1b[38;2;103;150;230mr');
    expect(result).toContain('\x1b[38;2;205;151;49mw');
    expect(result).toContain('\x1b[38;2;244;71;71mx');
  });

  it('does not mistake cursor-control-only remote output for colored output', () => {
    expect(colorizePlainLine('\x1b[Kdrwxrwxr-x 7 renew renew 46 1月  29 2021 test')).toContain('\x1b[38;2;178;103;230md');
  });

  it('keeps clear-screen control sequences intact', () => {
    const clear = '\x1b[H\x1b[2J\x1b[3J';
    expect(colorizePlainLine(clear)).toBe(clear);
  });

  it('handles lines split across packets', () => {
    const stream = new SemanticTerminalStream(() => true);
    expect(stream.push(bytes('drwxrwxr-x 7 renew'))).toEqual(new Uint8Array());
    expect(stream.push(bytes(' renew 46 1月  29 2021 test\n'))).not.toEqual(new Uint8Array());
  });
});
