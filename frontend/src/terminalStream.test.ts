import { describe, expect, it } from 'vitest';
import { LineTimestamp } from './terminalStream';
import { colorForRole, load, type CustomAppearance } from './appearance';

const bytes = (value: string) => new TextEncoder().encode(value);
const decode = (value: Uint8Array) => new TextDecoder().decode(value);
const plain = (value: Uint8Array) => decode(value).replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]/g, '');
const time = new Date('2026-11-20T12:34:56');
const palette = load();
const ansiFg = (role: keyof CustomAppearance) => {
  const hex = colorForRole(role, palette);
  const rgb = [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16)).join(';');
  return '\x1b[38;2;' + rgb + 'm';
};
const currentStamp = ansiFg('currentTimestamp') + '[12:34:56]';

describe('LineTimestamp', () => {
  it('reads changed timestamp colors without rebuilding the stream or resetting line state', () => {
    let palette = { ...load(), historyTimestamp: '#112233', currentTimestamp: '#223344' };
    const formatter = new LineTimestamp(() => true, () => time, () => palette);
    expect(decode(formatter.apply(bytes('output')))).toContain('\x1b[38;2;17;34;51m');
    palette = { ...palette, historyTimestamp: '#445566', currentTimestamp: '#556677' };
    const next = decode(formatter.apply(bytes(' continued\r\n[root@host ~]$ ')));
    expect(next.match(/\[12:34:56\]/g)).toHaveLength(1);
    expect(next).toContain('\x1b[38;2;85;102;119m');
    expect(decode(formatter.apply(bytes('\r\noutput\r\n')))).toContain('\x1b[38;2;68;85;102m');
  });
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

  it('suppresses the padded zsh marker and timestamps the real prompt', () => {
    const formatter = new LineTimestamp(() => true, () => time);
    const control = bytes('\x1b[1m\x1b[7m%\x1b[27m\x1b[0m \r\x1b[Jprompt ');
    const result = decode(formatter.apply(control));
    expect(result).toContain(currentStamp);
    expect(result).not.toContain('\x1b[7m%');
    expect(result).toContain('prompt');
  });

  it('keeps the zsh prompt intact when its marker is split across packets', () => {
    const formatter = new LineTimestamp(() => true, () => time);
    formatter.apply(bytes('\x1b[1m'));
    expect(formatter.apply(bytes('\x1b[7m%'))).toEqual(new Uint8Array());
    const output = decode(formatter.apply(bytes('\x1b[27m\x1b[0m \r\x1b[J[renew@beifen ~]$ ')));
    expect(output).not.toContain('\x1b[7m%');
    expect(output.match(/\[renew@beifen ~\]\$/g)).toHaveLength(1);
    expect(output).toContain(currentStamp);
  });

  it('timestamps the exact initial zsh packet sequence', () => {
    const formatter = new LineTimestamp(() => true, () => time);
    const first = '\x1b[1m\x1b[7m%\x1b[27m\x1b[1m\x1b[0m                                                                                                                       \r \r';
    const second = '\r\x1b[0m\x1b[27m\x1b[24m\x1b[Jlucas@bogon ~ % \x1b[K\x1b[?2004h';
    expect(formatter.apply(bytes(first))).toEqual(new Uint8Array());
    const output = decode(formatter.apply(bytes(second)));
    expect(output).toContain(currentStamp);
    expect(output.match(/lucas@bogon ~ %/g)).toHaveLength(1);
  });

  it('preserves real input echoed inside the zsh padding erase sequence', () => {
    const formatter = new LineTimestamp(() => true, () => time);
    const first = '\x1b[1m\x1b[7m%\x1b[27m\x1b[1m\x1b[0m   \r \r';
    const second = '\r\x1b[0m\x1b[27m\x1b[24m\x1b[Jlucas@bogon ~ % \x1b[K\x1b[?2004h';
    formatter.apply(bytes(first));
    const output = decode(formatter.apply(bytes('ls' + second)));
    expect(plain(bytes(output))).toContain('lucas@bogon ~ % ls');
    expect(output.match(/lucas@bogon ~ %/g)).toHaveLength(1);
  });

  it('uses the history color for output and the current color for the active prompt', () => {
    const formatter = new LineTimestamp(() => true, () => time);
    expect(decode(formatter.apply(bytes('plain output')))).toContain(ansiFg('historyTimestamp'));
    const promptFormatter = new LineTimestamp(() => true, () => time);
    expect(decode(promptFormatter.apply(bytes('[renew@beifen ~]$ ')))).toContain(ansiFg('currentTimestamp'));
    expect(colorForRole('historyTimestamp', palette)).not.toBe(colorForRole('currentTimestamp', palette));
  });

  it('keeps timestamping text that follows terminal control packets', () => {
    const formatter = new LineTimestamp(() => true, () => time);
    const output = plain(formatter.apply(bytes('\x1b[?2004l\r\r\nplain output\r\n')));
    expect(output).toContain('[12:34:56] plain output');
    expect(output.match(/\[12:34:56\]/g)).toHaveLength(1);
  });

  it('timestamps a prompt arriving after a newline in another packet', () => {
    const formatter = new LineTimestamp(() => true, () => time);
    formatter.apply(bytes('previous output\r\n'));
    expect(plain(formatter.apply(bytes('\x1b[?2004h[renew@beifen ~]$ ')))).toContain('[12:34:56] [renew@beifen ~]$ ');
  });

  it('puts the timestamp before tab-indented script lines instead of inside the indent', () => {
    const formatter = new LineTimestamp(() => true, () => time);
    const output = plain(formatter.apply(bytes('#!/bin/bash\r\n\techo "已启动 node"\r\n\t\texit 0\r\n')));
    expect(output).toContain('[12:34:56] \techo "已启动 node"');
    expect(output).toContain('[12:34:56] \t\texit 0');
    expect(output).not.toContain('\t[12:34:56]');
  });

  it('timestamps a redrawn prompt without removing its editing controls', () => {
    const formatter = new LineTimestamp(() => true, () => time);
    formatter.apply(bytes('[renew@beifen ~]$ '));
    const output = decode(formatter.apply(bytes('\r\x1b[K[renew@beifen ~]$ ')));
    expect(output.startsWith('\r\x1b[K' + currentStamp)).toBe(true);
    expect(output.match(/\[12:34:56\]/g)).toHaveLength(1);
  });

  it('timestamps the first prompt after a clear-screen sequence', () => {
    const formatter = new LineTimestamp(() => true, () => time);
    formatter.apply(bytes('previous prompt $ '));
    const output = decode(formatter.apply(bytes('\x1b[H\x1b[2J\x1b[3J[renew@beifen ~]$ ')));
    expect(output.match(/\[12:34:56\]/g)).toHaveLength(1);
    expect(output).toContain(currentStamp);
  });

  it('waits for a split terminal control sequence instead of injecting a timestamp into it', () => {
    const formatter = new LineTimestamp(() => true, () => time);
    expect(plain(formatter.apply(bytes('output\r\n\x1b')))).toBe('[12:34:56] output\r\n');
    expect(plain(formatter.apply(bytes('[?2004hnext line\r\n')))).toBe('[12:34:56] next line\r\n');
  });

  it('does not mistake an OSC newline for a new terminal row', () => {
    const formatter = new LineTimestamp(() => true, () => time);
    expect(formatter.apply(bytes('\x1b]0;window\n'))).toEqual(new Uint8Array());
    expect(plain(formatter.apply(bytes('title\x07real output')))).toMatch(/\[12:34:56\] real output$/);
  });

  it('replays the server color after the injected timestamp instead of resetting it', () => {
    const formatter = new LineTimestamp(() => true, () => time);
    const output = decode(formatter.apply(bytes('\x1b[31mRED-SERVER\x1b[0m plain-tail 42\r\n')));
    expect(output).toContain('\x1b[39m \x1b[31mRED-SERVER');
    expect(plain(bytes(output))).toContain('[12:34:56] RED-SERVER plain-tail 42');
  });

  it('replays SGR state that started on an earlier line', () => {
    const formatter = new LineTimestamp(() => true, () => time);
    formatter.apply(bytes('\x1b[32mgreen start'));
    const output = decode(formatter.apply(bytes('\r\nstill green\r\n')));
    expect(output).toContain('\x1b[39m \x1b[32mstill green');
  });

  it('does not leak zsh prompt bold into later output after the marker is replaced', () => {
    const formatter = new LineTimestamp(() => true, () => time);
    const first = '\x1b[1m\x1b[7m%\x1b[27m\x1b[1m\x1b[0m   \r \r';
    const second = '\r\x1b[0m\x1b[27m\x1b[24m\x1b[Jlucas@bogon ~ % \x1b[K\x1b[?2004h';
    formatter.apply(bytes(first));
    const prompt = decode(formatter.apply(bytes(second)));
    expect(prompt).toContain('\x1b[0m');
    const output = decode(formatter.apply(bytes('\r\n\x1b[31mRED\x1b[0m tail\r\n')));
    expect(output).toContain('\x1b[31mRED');
    expect(output).not.toContain('\x1b[1m');
  });

  it('stays linear on binary floods: a multi-megabyte packet with many newlines', () => {
    const formatter = new LineTimestamp(() => true, () => time);
    // 4 MiB of binary junk with a newline every 64 bytes (~65k line starts).
    const line = new Uint8Array(64).fill(0xc3);
    line[63] = 10;
    const flood = new Uint8Array(64 * 1024 * 64);
    for (let offset = 0; offset < flood.length; offset += 64) flood.set(line, offset);
    const started = performance.now();
    const output = formatter.apply(flood);
    const elapsed = performance.now() - started;
    expect(output.length).toBeGreaterThan(flood.length); // one stamp per line
    expect(elapsed).toBeLessThan(4000); // O(n²) full-remainder decodes took minutes
    // Timestamps still work right after the flood.
    expect(plain(formatter.apply(bytes('[root@host ~]$ ')))).toContain('[12:34:56] [root@host ~]$');
  });
});
