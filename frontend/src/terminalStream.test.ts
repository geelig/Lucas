import { describe, expect, it } from 'vitest';
import { LineTimestamp } from './terminalStream';

const bytes = (value: string) => new TextEncoder().encode(value);
const decode = (value: Uint8Array) => new TextDecoder().decode(value);
const plain = (value: Uint8Array) => decode(value).replace(/\x1b\[[0-9;]*m/g, '');
const time = new Date('2026-11-20T12:34:56');

describe('LineTimestamp', () => {
  it('adds one timestamp per line and carries partial lines across packets', () => {
    const formatter = new LineTimestamp(() => true, () => time);
    const first = plain(formatter.apply(bytes('hello')));
    const second = decode(formatter.apply(bytes(' world\r\nnext')));
    expect(first).toContain('[12:34:56] hello');
    expect(second.match(/\[12:34:56\]/g)).toHaveLength(1);
    expect(second).toContain(' world\r\n');
    expect(second).toContain('next');
  });

  it('can be disabled without changing bytes', () => {
    const input = bytes('plain\n');
    expect(new LineTimestamp(() => false).apply(input)).toEqual(input);
  });

  it('does not create a timestamp-only line for terminal control packets', () => {
    const formatter = new LineTimestamp(() => true, () => time);
    formatter.apply(bytes('output\r\n'));
    const control = bytes('\x1b[?2004h');
    expect(formatter.apply(control)).toEqual(control);
    expect(plain(formatter.apply(bytes('prompt ')))).toContain('[12:34:56] prompt');
  });

  it('leaves the zsh inverse-percent prompt marker untouched', () => {
    const formatter = new LineTimestamp(() => true, () => time);
    const control = bytes('\x1b[1m\x1b[7m%\x1b[27m\x1b[0m \r\x1b[Jprompt ');
    const result = decode(formatter.apply(control));
    expect(result).toContain('\x1b[38;2;249;38;114m[12:34:56]');
    expect(result).not.toContain('\x1b[7m%');
    expect(result).toContain('prompt');
  });

  it('uses white for output and red for the active prompt', () => {
    const formatter = new LineTimestamp(() => true, () => time);
    expect(decode(formatter.apply(bytes('plain output')))).toContain('\x1b[38;2;248;248;242m');
    const promptFormatter = new LineTimestamp(() => true, () => time);
    expect(decode(promptFormatter.apply(bytes('[renew@beifen ~]$ ')))).toContain('\x1b[38;2;249;38;114m');
  });
});
