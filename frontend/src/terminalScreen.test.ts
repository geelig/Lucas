import { describe, expect, it } from 'vitest';
import { AlternateScreenTracker, FullScreenGuard } from './terminalScreen';
import { LineTimestamp } from './terminalStream';
import { SemanticTerminalStream } from './terminalSemantic';

const bytes = (value: string) => new TextEncoder().encode(value);
const decode = (value: Uint8Array) => new TextDecoder().decode(value);
const join = (chunks: Uint8Array[]) => chunks.map((chunk) => decode(chunk)).join('');
const plain = (value: string) => value.replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]/g, '');
const time = new Date('2026-11-20T12:34:56');

describe('AlternateScreenTracker', () => {
  it('splits shell output, alternate-screen output and the return to the shell in order', () => {
    const tracker = new AlternateScreenTracker();
    const segments = tracker.split(bytes('shell line\r\n\x1b[?1049h\x1b[2Jvim body\x1b[?1049lback to shell'));
    expect(segments.map((segment) => [segment.direct, decode(segment.bytes)])).toEqual([
      [false, 'shell line\r\n'],
      [true, '\x1b[?1049h\x1b[2Jvim body\x1b[?1049l'],
      [false, 'back to shell'],
    ]);
    expect(segments[2].fresh).toBe(true);
    expect(tracker.isActive).toBe(false);
  });

  it('keeps mode across packets and reassembles split switch sequences', () => {
    const tracker = new AlternateScreenTracker();
    expect(tracker.split(bytes('\x1b[?10'))).toEqual([]);
    const entered = tracker.split(bytes('49hfirst screen'));
    expect(tracker.isActive).toBe(true);
    expect(entered.map((segment) => [segment.direct, decode(segment.bytes)])).toEqual([[true, '\x1b[?1049hfirst screen']]);
    const middle = tracker.split(bytes('more vim text'));
    expect(middle.map((segment) => decode(segment.bytes))).toEqual(['more vim text']);
    expect(middle[0].direct).toBe(true);
    const left = tracker.split(bytes('\x1b[?1049lprompt $ '));
    expect(tracker.isActive).toBe(false);
    expect(left.map((segment) => [segment.direct, decode(segment.bytes)])).toEqual([
      [true, '\x1b[?1049l'],
      [false, 'prompt $ '],
    ]);
  });

  it.each(['?47', '?1047', '?1049'])('recognises the %s alternate-screen mode', (mode) => {
    const tracker = new AlternateScreenTracker();
    tracker.split(bytes('\x1b[' + mode + 'h'));
    expect(tracker.isActive).toBe(true);
    tracker.split(bytes('\x1b[' + mode + 'l'));
    expect(tracker.isActive).toBe(false);
  });

  it('does not treat OSC text mentioning the mode as a switch', () => {
    const tracker = new AlternateScreenTracker();
    const segments = tracker.split(bytes('\x1b]0;title ?1049h\x07plain'));
    expect(tracker.isActive).toBe(false);
    expect(segments.every((segment) => !segment.direct)).toBe(true);
    const largeCsi = new Uint8Array(1_000_003);
    largeCsi[0] = 27; largeCsi[1] = 91; largeCsi.fill(49, 2, -1); largeCsi[largeCsi.length - 1] = 109;
    expect(() => tracker.split(largeCsi)).not.toThrow();
    const largeMode = new Uint8Array(1_000_000);
    largeMode[0] = 27; largeMode[1] = 91; largeMode.fill(48, 2, -7);
    largeMode.set(bytes(';?1049h'), largeMode.length - 7);
    expect(() => tracker.split(largeMode)).not.toThrow();
    expect(tracker.isActive).toBe(true);
  });

  it('waits for a split OSC terminator instead of misreading its body', () => {
    const tracker = new AlternateScreenTracker();
    expect(tracker.split(bytes('\x1b]0;unfinished'))).toEqual([]);
    const segments = tracker.split(bytes(' title\x07\x1b[?1049hvim'));
    expect(tracker.isActive).toBe(true);
    expect(join(segments.map((segment) => segment.bytes))).toBe('\x1b]0;unfinished title\x07\x1b[?1049hvim');
  });
});

describe('FullScreenGuard', () => {
  const makeGuard = () => {
    const semantic = new SemanticTerminalStream(() => true);
    const timestamps = new LineTimestamp(() => true, () => time);
    return { guard: new FullScreenGuard(semantic, timestamps), semantic, timestamps };
  };

  it('passes vim bytes through untouched and never stamps the alternate screen', () => {
    const { guard } = makeGuard();
    guard.route(bytes('vim notes.txt\r\n'));
    const chunks = guard.route(bytes('\x1b[?1049h\x1b[?25l\x1b[2J\x1b[H~\r\n~\r\n"notes.txt" 0L, 0C'));
    const direct = chunks.map(decode).join('');
    expect(direct).toContain('\x1b[?1049h\x1b[?25l\x1b[2J\x1b[H~\r\n~\r\n"notes.txt" 0L, 0C');
    expect(direct).not.toContain('7770;');
    const typed = guard.route(bytes('ihello world'));
    expect(typed.map(decode).join('')).toBe('ihello world');
  });

  it('lands buffered shell text before the full-screen program takes over', () => {
    const { guard, semantic } = makeGuard();
    guard.route(bytes('vim notes.txt'));
    expect(semantic.hasPending).toBe(true);
    const chunks = guard.route(bytes('\x1b[?1049h\x1b[2J'));
    const raw = chunks.map(decode).join('');
    expect(plain(raw).indexOf('vim notes.txt')).toBeGreaterThanOrEqual(0);
    expect(raw.indexOf('vim')).toBeLessThan(raw.indexOf('\x1b[?1049h'));
    expect(semantic.hasPending).toBe(false);
  });

  it('resumes timestamped shell output on a fresh line after vim exits', () => {
    const { guard } = makeGuard();
    guard.route(bytes('\x1b[?1049h\x1b[2Jvim body'));
    const chunks = guard.route(bytes('\x1b[?1049l[renew@beifen ~]$ '));
    const output = chunks.map(decode).join('');
    expect(output).toContain('\x1b[?1049l');
    expect(output.match(/\x1b\]7770;12:34:56;prompt\x07/g)).toHaveLength(1);
    expect(plain(output)).toContain('[renew@beifen ~]$ ');
  });

  it('keeps semantic colors off full-screen content but back on for shell output', () => {
    const { guard } = makeGuard();
    const vimChunks = guard.route(bytes('\x1b[?1049hdrwxrwxr-x 7 renew renew 46 1月 29 2021 test\r\n'));
    expect(vimChunks.map(decode).join('')).not.toContain('\x1b[38;2;');
    const shellChunks = guard.route(bytes('\x1b[?1049ldrwxrwxr-x 7 renew renew 46 1月 29 2021 test\r\n'));
    expect(shellChunks.map(decode).join('')).toContain('\x1b[38;2;');
  });

  it('idle flush lands a split escape tail instead of swallowing the echo', () => {
    const { guard } = makeGuard();
    // A keystroke echo whose packet ends mid-escape: the visible byte must
    // land on the idle flush, not stick in the timestamp stage until the
    // next output arrives. The tracker keeps the split ESC for reassembly.
    guard.route(bytes('c\x1b[3'));
    expect(guard.hasHeld).toBe(true);
    const raw = guard.flushIdle().map(decode).join('');
    expect(raw).toContain('c');
    expect(guard.hasHeld).toBe(false);
  });

  it('idle flush lands a partial zsh prompt marker held by the timestamp stage', () => {
    const { guard } = makeGuard();
    guard.route(bytes('\x1b[1m\x1b[7m'));
    expect(guard.hasHeld).toBe(true);
    const raw = guard.flushIdle().map(decode).join('');
    expect(raw).toContain('\x1b[7m');
    expect(guard.hasHeld).toBe(false);
  });
});
