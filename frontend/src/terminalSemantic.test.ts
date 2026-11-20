import { describe, expect, it } from 'vitest';
import { colorizePlainLine, SemanticTerminalStream } from './terminalSemantic';

const bytes = (value: string) => new TextEncoder().encode(value);

describe('semantic terminal colors', () => {
  it('colors uncoloured ls permissions, owners, sizes, dates and names', () => {
    const result = colorizePlainLine('drwxrwxr-x 7 renew renew 46 1月  29 2021 test');
    expect(result).toContain('\x1b[94mdrwxrwxr-x');
    expect(result).toContain('\x1b[92mrenew');
    expect(result).toContain('\x1b[95m46');
    expect(result).toContain('\x1b[94mtest');
  });

  it('colors prompts and preserves existing ANSI', () => {
    expect(colorizePlainLine('[renew@beifen ~]$ ')).toContain('\x1b[92mrenew');
    const existing = '\x1b[31malready\x1b[0m';
    expect(colorizePlainLine(existing)).toBe(existing);
  });

  it('accepts numeric months from non-Chinese locales', () => {
    expect(colorizePlainLine('-rw-r--r-- 1 root root 394 11  10 2021 l.pub')).toContain('\x1b[91m-rw-r--r--');
  });

  it('does not mistake cursor-control-only remote output for colored output', () => {
    expect(colorizePlainLine('\x1b[Kdrwxrwxr-x 7 renew renew 46 1月  29 2021 test')).toContain('\x1b[94mdrwxrwxr-x');
  });

  it('handles lines split across packets', () => {
    const stream = new SemanticTerminalStream(() => true);
    expect(stream.push(bytes('drwxrwxr-x 7 renew'))).toEqual(new Uint8Array());
    expect(stream.push(bytes(' renew 46 1月  29 2021 test\n'))).not.toEqual(new Uint8Array());
  });
});
