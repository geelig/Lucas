import { describe, expect, it } from 'vitest';
import { LineTimestamp } from './terminalStream';

const bytes = (value: string) => new TextEncoder().encode(value);
const decode = (value: Uint8Array) => new TextDecoder().decode(value);
// Strip CSI packets and every OSC packet (including the private 7770 stamp).
const plain = (value: Uint8Array) => decode(value).replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]/g, '').replace(/\x1b\][^\x07]*\x07/g, '');
const time = new Date('2026-11-20T12:34:56');
const stamp = (role: 'prompt' | 'history') => `\x1b]7770;12:34:56;${role}\x07`;

describe('LineTimestamp', () => {
  it('marks prompts and history with distinct OSC roles instead of buffer cells', () => {
    const formatter = new LineTimestamp(() => true, () => time);
    expect(decode(formatter.apply(bytes('plain output')))).toContain(stamp('history'));
    const promptFormatter = new LineTimestamp(() => true, () => time);
    expect(decode(promptFormatter.apply(bytes('[renew@beifen ~]$ ')))).toContain(stamp('prompt'));
  });

  it('adds one zero-cell stamp per line and carries partial lines across packets', () => {
    const formatter = new LineTimestamp(() => true, () => time);
    const first = decode(formatter.apply(bytes('hello')));
    const second = decode(formatter.apply(bytes(' world\r\nnext')));
    expect(first).toBe(stamp('history') + 'hello');
    expect(second.match(/7770;/g)).toHaveLength(1);
    expect(plain(formatter.apply(bytes('')))).toBe('');
    expect(second).toContain(' world\r\n');
    expect(second).toContain('next');
  });

  it('can be disabled without changing bytes', () => {
    const input = bytes('plain\n');
    expect(new LineTimestamp(() => false).apply(input)).toEqual(input);
    let enabled = true;
    const formatter = new LineTimestamp(() => enabled, () => time);
    formatter.apply(bytes('old'));
    enabled = false;
    expect(formatter.apply(bytes(' line\r\n'))).toEqual(bytes(' line\r\n'));
    enabled = true;
    expect(decode(formatter.apply(bytes('new line')))).toBe(stamp('history') + 'new line');

    enabled = false;
    const split = new LineTimestamp(() => enabled, () => time);
    split.apply(bytes('partial'));
    enabled = true;
    expect(decode(split.apply(bytes(' continuation')))).toBe(' continuation');
    split.reset();
    enabled = false;
    split.apply(bytes('\x1b'));
    enabled = true;
    expect(decode(split.apply(bytes('[31mred')))).toBe('\x1b[31m' + stamp('history') + 'red');
  });

  it('does not create a timestamp-only line for terminal control packets', () => {
    const formatter = new LineTimestamp(() => true, () => time);
    formatter.apply(bytes('output\r\n'));
    const control = bytes('\x1b[?2004h');
    expect(formatter.apply(control)).toEqual(control);
    expect(decode(formatter.apply(bytes('prompt ')))).toContain(stamp('history'));
  });

  it('suppresses the padded zsh marker and timestamps the real prompt', () => {
    const formatter = new LineTimestamp(() => true, () => time);
    const control = bytes('\x1b[1m\x1b[7m%\x1b[27m\x1b[0m \r\x1b[Jprompt ');
    const result = decode(formatter.apply(control));
    expect(result).toContain(stamp('prompt'));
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
    expect(output).toContain(stamp('prompt'));
  });

  it('timestamps the exact initial zsh packet sequence', () => {
    const formatter = new LineTimestamp(() => true, () => time);
    const first = '\x1b[1m\x1b[7m%\x1b[27m\x1b[1m\x1b[0m                                                                                                                       \r \r';
    const second = '\r\x1b[0m\x1b[27m\x1b[24m\x1b[Jlucasterm@bogon ~ % \x1b[K\x1b[?2004h';
    expect(formatter.apply(bytes(first))).toEqual(new Uint8Array());
    const output = decode(formatter.apply(bytes(second)));
    expect(output).toContain(stamp('prompt'));
    expect(output.match(/lucasterm@bogon ~ %/g)).toHaveLength(1);
  });

  it('passes a content-carrying marker through natively instead of rewriting echo away', () => {
    const formatter = new LineTimestamp(() => true, () => time);
    const first = '\x1b[1m\x1b[7m%\x1b[27m\x1b[1m\x1b[0m   \r \r';
    const second = '\r\x1b[0m\x1b[27m\x1b[24m\x1b[Jlucasterm@bogon ~ % \x1b[K\x1b[?2004h';
    formatter.apply(bytes(first));
    const output = decode(formatter.apply(bytes('ls' + second)));
    // The typed echo interleaved with the marker must survive byte-for-byte
    // in its original position: no discard, no reordering, no duplication.
    const noStamps = output.replace(/\x1b\]7770;[^\x07]*\x07/g, '');
    expect(noStamps).toContain('ls' + second);
    expect(output.match(/ls/g)).toHaveLength(1);
    expect(noStamps).toContain('\x1b[7m%');
  });

  it('never drops a backspace redraw interleaved inside the zsh marker padding', () => {
    const formatter = new LineTimestamp(() => true, () => time);
    // Real zsh capture: typing d after c echoes BS + full-line redraw. When
    // that echo lands inside the marker range (before the padding tail), the
    // old rewrite discarded it and the keystroke vanished from the screen.
    const packet = '\x1b[1m\x1b[7m%\x1b[27m\x1b[1m\x1b[0m  \x08cd  \r \r' +
      '\r\x1b[0m\x1b[27m\x1b[24m\x1b[Jlucas@host ~ % \x1b[K\x1b[?2004h';
    const output = decode(formatter.apply(bytes(packet)));
    expect(output).toContain('\x08cd');
    expect(output.match(/cd/g)).toHaveLength(1);
  });

  it('keeps every keystroke when echoes interleave with a held split marker', () => {
    const formatter = new LineTimestamp(() => true, () => time);
    const first = '\x1b[1m\x1b[7m%\x1b[27m\x1b[1m\x1b[0m   \r \r';
    const second = '\r\x1b[0m\x1b[27m\x1b[24m\x1b[Jlucas@host ~ % \x1b[K\x1b[?2004h';
    expect(formatter.apply(bytes(first))).toEqual(new Uint8Array());
    expect(formatter.apply(bytes('c'))).toEqual(new Uint8Array());
    expect(formatter.apply(bytes('\x08cd'))).toEqual(new Uint8Array());
    const output = decode(formatter.apply(bytes(second)));
    expect(output).toContain('c\x08cd');
    expect(output.match(/\x08cd/g)).toHaveLength(1);
    expect(output.match(/lucas@host ~ %/g)).toHaveLength(1);
  });

  it('replays a real zsh capture byte-for-byte: every typed key survives', () => {
    const formatter = new LineTimestamp(() => true, () => time);
    const padding = ' '.repeat(119);
    const marker = '\x1b[1m\x1b[7m%\x1b[27m\x1b[1m\x1b[0m' + padding + '\r \r';
    const prompt = '\r\x1b[0m\x1b[27m\x1b[24m\x1b[Jlucas@Lucas-Mac-mini ~ % \x1b[K\x1b[?2004h';
    const packets = [
      marker, prompt, 'c', '\x08cd', 'e', 'f', '\x08 \x08',
      '\x1b[?2004l\r\r\n', 'zsh: command not found: cde\r\n',
      marker, prompt, 'g', '\x08gh', '\x1b[?2004l\r\r\n',
    ];
    let output = '';
    for (const packet of packets) output += decode(formatter.apply(bytes(packet)));
    // Every keystroke echo must appear exactly once, in order.
    const echoes = ['c', '\x08cd', 'e', 'f', '\x08 \x08', 'g', '\x08gh'];
    let cursor = 0;
    for (const echo of echoes) {
      const at = output.indexOf(echo, cursor);
      expect(at, 'missing echo ' + JSON.stringify(echo)).toBeGreaterThanOrEqual(0);
      cursor = at + echo.length;
    }
    expect(output.match(/\x08cd/g)).toHaveLength(1);
    expect(output.match(/\x08gh/g)).toHaveLength(1);
    expect(output.match(/lucas@Lucas-Mac-mini ~ %/g)).toHaveLength(2);
  });

  it('does not reorder echo across two prompts merged into one packet', () => {
    const formatter = new LineTimestamp(() => true, () => time);
    const marker = '\x1b[1m\x1b[7m%\x1b[27m\x1b[1m\x1b[0m   \r \r';
    const prompt = '\r\x1b[0m\x1b[27m\x1b[24m\x1b[Jlucas@host ~ % \x1b[K';
    const packet = marker + 'cd' + prompt + '\x1b[?2004l\r\r\noutput\r\n' + marker + prompt;
    const output = decode(formatter.apply(bytes(packet)));
    // The echo belongs to the first prompt line and must stay on it.
    expect(output.indexOf('cd')).toBeLessThan(output.indexOf('output'));
    expect(output.match(/cd/g)).toHaveLength(1);
  });

  it('keeps timestamping text that follows terminal control packets', () => {
    const formatter = new LineTimestamp(() => true, () => time);
    const raw = decode(formatter.apply(bytes('\x1b[?2004l\r\r\nplain output\r\n')));
    expect(raw.match(/7770;/g)).toHaveLength(1);
    // Control bytes pass through untouched; only the zsh marker is rewritten.
    expect(plain(bytes(raw))).toBe('\r\r\nplain output\r\n');
  });

  it('timestamps a prompt arriving after a newline in another packet', () => {
    const formatter = new LineTimestamp(() => true, () => time);
    formatter.apply(bytes('previous output\r\n'));
    const raw = decode(formatter.apply(bytes('\x1b[?2004h[renew@beifen ~]$ ')));
    expect(raw).toContain(stamp('prompt'));
    expect(plain(bytes(raw))).toContain('[renew@beifen ~]$ ');
  });

  it('puts the stamp before tab-indented script lines instead of inside the indent', () => {
    const formatter = new LineTimestamp(() => true, () => time);
    const raw = decode(formatter.apply(bytes('#!/bin/bash\r\n\techo "已启动 node"\r\n\t\texit 0\r\n')));
    expect(raw).toContain(stamp('history') + '\techo "已启动 node"');
    expect(raw).toContain(stamp('history') + '\t\texit 0');
    expect(raw).not.toContain('\t' + stamp('history'));
  });

  it('timestamps a redrawn prompt without removing its editing controls', () => {
    const formatter = new LineTimestamp(() => true, () => time);
    formatter.apply(bytes('[renew@beifen ~]$ '));
    const output = decode(formatter.apply(bytes('\r\x1b[K[renew@beifen ~]$ ')));
    expect(output.startsWith('\r\x1b[K' + stamp('prompt'))).toBe(true);
    expect(output.match(/7770;/g)).toHaveLength(1);
  });

  it('timestamps the first prompt after a clear-screen sequence', () => {
    const formatter = new LineTimestamp(() => true, () => time);
    formatter.apply(bytes('previous prompt $ '));
    const output = decode(formatter.apply(bytes('\x1b[H\x1b[2J\x1b[3J[renew@beifen ~]$ ')));
    expect(output.match(/7770;/g)).toHaveLength(1);
    expect(output).toContain(stamp('prompt'));
  });

  it('waits for a split terminal control sequence instead of injecting a stamp into it', () => {
    const formatter = new LineTimestamp(() => true, () => time);
    expect(plain(formatter.apply(bytes('output\r\n\x1b')))).toBe('output\r\n');
    expect(plain(formatter.apply(bytes('[?2004hnext line\r\n')))).toBe('next line\r\n');
  });

  it('does not mistake an OSC newline for a new terminal row', () => {
    const formatter = new LineTimestamp(() => true, () => time);
    expect(formatter.apply(bytes('\x1b]0;window\n'))).toEqual(new Uint8Array());
    const raw = decode(formatter.apply(bytes('title\x07real output')));
    expect(raw.endsWith(stamp('history') + 'real output')).toBe(true);
    expect(raw.match(/7770;/g)).toHaveLength(1);
  });

  it('passes server SGR bytes through untouched: the stamp occupies no cells', () => {
    const formatter = new LineTimestamp(() => true, () => time);
    const output = decode(formatter.apply(bytes('\x1b[31mRED-SERVER\x1b[0m plain-tail 42\r\n')));
    // The zero-cell stamp sits right before the first visible byte; leading
    // SGR packets keep their original position and are never rewritten.
    expect(output).toContain('\x1b[31m' + stamp('history') + 'RED-SERVER');
    expect(output).not.toContain('\x1b[39m');
    expect(plain(bytes(output))).toBe('RED-SERVER plain-tail 42\r\n');
  });

  it('keeps SGR state that started on an earlier line without replaying it', () => {
    const formatter = new LineTimestamp(() => true, () => time);
    formatter.apply(bytes('\x1b[32mgreen start'));
    const output = decode(formatter.apply(bytes('\r\nstill green\r\n')));
    expect(output).toBe('\r\n' + stamp('history') + 'still green\r\n');
  });

  it('does not leak zsh prompt bold into later output after the marker is replaced', () => {
    const formatter = new LineTimestamp(() => true, () => time);
    const first = '\x1b[1m\x1b[7m%\x1b[27m\x1b[1m\x1b[0m   \r \r';
    const second = '\r\x1b[0m\x1b[27m\x1b[24m\x1b[Jlucasterm@bogon ~ % \x1b[K\x1b[?2004h';
    formatter.apply(bytes(first));
    const prompt = decode(formatter.apply(bytes(second)));
    expect(prompt).toContain('\x1b[0m');
    const output = decode(formatter.apply(bytes('\r\n\x1b[31mRED\x1b[0m tail\r\n')));
    expect(output).toContain('\x1b[31m' + stamp('history') + 'RED');
    expect(output).not.toContain('\x1b[1m');
  });

  it('stays linear on binary floods: a multi-megabyte packet with many newlines', () => {
    let clockReads = 0;
    const formatter = new LineTimestamp(() => true, () => { clockReads += 1; return time; });
    // 4 MiB of binary junk with a newline every 64 bytes (~65k line starts).
    const line = new Uint8Array(64).fill(0xc3);
    line[63] = 10;
    const flood = new Uint8Array(64 * 1024 * 64);
    for (let offset = 0; offset < flood.length; offset += 64) flood.set(line, offset);
    const started = performance.now();
    const output = formatter.apply(flood);
    const elapsed = performance.now() - started;
    expect(output.length).toBeGreaterThan(flood.length); // one OSC stamp per line
    expect(elapsed).toBeLessThan(4000); // O(n²) full-remainder decodes took minutes
    // Timestamps still work right after the flood.
    expect(decode(formatter.apply(bytes('[root@host ~]$ ')))).toContain(stamp('prompt'));
    expect(clockReads).toBe(2); // One clock/formatting pass per apply, not per row.
  });
});
