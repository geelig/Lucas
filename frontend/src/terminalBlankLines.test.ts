import { describe, expect, it } from 'vitest';
import { BlankLineCompactor } from './terminalBlankLines';
import { FullScreenGuard } from './terminalScreen';
import { LineTimestamp } from './terminalStream';
import { SemanticTerminalStream } from './terminalSemantic';

const bytes = (value: string) => new TextEncoder().encode(value);
const decode = (value: Uint8Array) => new TextDecoder().decode(value);

describe('BlankLineCompactor', () => {
  it('drops MOTD blank rows so banner pitch matches command output', () => {
    const compactor = new BlankLineCompactor(() => true);
    const output = decode(compactor.push(bytes('Last login: Wed Dec 2\r\n\r\nWelcome to Cloud !\r\n\r\n[root@app ~]# ')));
    expect(output).toBe('Last login: Wed Dec 2\r\nWelcome to Cloud !\r\n[root@app ~]# ');
  });

  it('keeps single line breaks and visible content byte-for-byte', () => {
    const compactor = new BlankLineCompactor(() => true);
    const listing = '-rw-r--r-- 1 root root 46 Jul 5 2017 a.sql\r\ndrwxr-xr-x 2 root root 4096 Nov 13 dir\r\n';
    expect(decode(compactor.push(bytes(listing)))).toBe(listing);
  });

  it('handles blank lines split across packets', () => {
    const compactor = new BlankLineCompactor(() => true);
    let output = decode(compactor.push(bytes('banner\r')));
    output += decode(compactor.push(bytes('\n\r')));
    output += decode(compactor.push(bytes('\nnext\r\n')));
    expect(output).toBe('banner\r\nnext\r\n');
  });

  it('never eats a lone carriage return redraw', () => {
    const compactor = new BlankLineCompactor(() => true);
    let output = decode(compactor.push(bytes('line\r\n')));
    output += decode(compactor.push(bytes('\r')));
    output += decode(compactor.push(bytes('\x1b[Kprompt $ ls')));
    expect(output).toBe('line\r\n\r\x1b[Kprompt $ ls');
  });

  it('treats SGR-only rows as blank but replays the color codes', () => {
    const compactor = new BlankLineCompactor(() => true);
    const output = decode(compactor.push(bytes('a\r\n\x1b[0m\r\n\x1b[32mb\r\n')));
    expect(output).toBe('a\r\n\x1b[0m\x1b[32mb\r\n');
  });

  it('keeps erase and cursor controls intact and never drops lines after them', () => {
    const compactor = new BlankLineCompactor(() => true);
    const clear = '\x1b[H\x1b[2J\r\n\r\n';
    expect(decode(compactor.push(bytes(clear)))).toBe(clear);
  });

  it('holds split escape sequences and releases them on flush', () => {
    const compactor = new BlankLineCompactor(() => true);
    expect(decode(compactor.push(bytes('text\x1b[')))).toBe('text');
    expect(compactor.hasHeld).toBe(true);
    expect(decode(compactor.push(bytes('31mred')))).toBe('\x1b[31mred');
    const held = new BlankLineCompactor(() => true);
    held.push(bytes('tail\r'));
    expect(decode(held.flush())).toBe('\r');
    expect(held.hasHeld).toBe(false);
  });

  it('passes everything through untouched when disabled', () => {
    const compactor = new BlankLineCompactor(() => false);
    const banner = 'a\r\n\r\n\r\nb\r\n';
    expect(decode(compactor.push(bytes(banner)))).toBe(banner);
  });

  it('releases a held carriage return when switched off mid-stream', () => {
    let enabled = true;
    const compactor = new BlankLineCompactor(() => enabled);
    expect(decode(compactor.push(bytes('a\r\n\r')))).toBe('a\r\n');
    enabled = false;
    expect(decode(compactor.push(bytes('\nb')))).toBe('\r\nb');
  });
});

describe('FullScreenGuard with blank-line compaction', () => {
  const time = new Date('2026-12-03T08:50:12');
  const makeGuard = (compact = true) => {
    const semantic = new SemanticTerminalStream(() => true);
    const timestamps = new LineTimestamp(() => true, () => time);
    const blankLines = new BlankLineCompactor(() => compact);
    return new FullScreenGuard(semantic, timestamps, blankLines);
  };

  it('gives every banner row the same single-row pitch with timestamps', () => {
    const guard = makeGuard();
    const chunks = guard.route(bytes('Last login: today\r\n\r\nWelcome !\r\n\r\n[root@app ~]# '));
    const raw = chunks.map(decode).join('') + guard.flushIdle().map(decode).join('');
    expect(raw.match(/\x1b\]7770;08:50:12;history\x07/g)).toHaveLength(2);
    expect(raw.match(/\x1b\]7770;08:50:12;prompt\x07/g)).toHaveLength(1);
    const plain = raw.replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]/g, '').replace(/\x1b\][^\x07]*\x07/g, '');
    expect(plain).toBe('Last login: today\r\nWelcome !\r\n[root@app ~]# ');
  });

  it('never compacts alternate-screen output', () => {
    const guard = makeGuard();
    const vim = '\x1b[?1049h\x1b[2Jline one\r\n\r\n\r\nline four';
    const chunks = guard.route(bytes(vim));
    expect(chunks.map(decode).join('')).toContain('line one\r\n\r\n\r\nline four');
  });

  it('flushes held bytes on idle so a split prompt never sticks', () => {
    const guard = makeGuard();
    guard.route(bytes('partial output'));
    expect(guard.hasHeld).toBe(true);
    const idle = guard.flushIdle().map(decode).join('');
    expect(idle).toContain('partial output');
    expect(guard.hasHeld).toBe(false);
  });
});
