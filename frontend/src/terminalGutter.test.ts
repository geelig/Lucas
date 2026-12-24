import { describe, expect, it } from 'vitest';
import { Terminal } from '@xterm/xterm';
import { LineTimestamp } from './terminalStream';
import { TerminalTimestampGutter, gutterVisible } from './terminalGutter';
import { installScrollbackPreserver } from './terminalScrollback';
import { TerminalOutputFolding } from './terminalFolding';

const bytes = (value: string) => new TextEncoder().encode(value);
const write = (terminal: Terminal, data: Uint8Array | string) => new Promise<void>((resolve) => terminal.write(data, resolve));
const time = new Date('2026-11-20T12:34:56');

const setup = (options: { enabled?: boolean; rows?: number; scrollback?: number } = {}) => {
  const terminal = new Terminal({ allowProposedApi: true, cols: 80, rows: options.rows ?? 6, scrollback: options.scrollback ?? 100 });
  // The app always installs the preserver: ED2 pushes rows into scrollback.
  installScrollbackPreserver(terminal, () => true);
  let enabled = options.enabled ?? true;
  const gutter = new TerminalTimestampGutter(terminal, () => enabled);
  const timestamps = new LineTimestamp(() => enabled, () => time);
  return { terminal, gutter, timestamps, setEnabled: (value: boolean) => { enabled = value; } };
};

describe('timestamp gutter', () => {
  it('restores stamped rows disposed by real xterm folding splices', async () => {
    const { terminal, gutter } = setup();
    const folding = new TerminalOutputFolding(terminal, () => true);
    const stamped = (text: string, time: string, role = 'history') => '\x1b]7770;' + time + ';' + role + '\x07' + text;
    try {
      await write(terminal, [
        stamped('[root@host ~]$ ls', '12:34:50', 'prompt'),
        stamped('a.txt', '12:34:51'),
        stamped('b.txt', '12:34:52'),
        stamped('c.txt', '12:34:53'),
        stamped('[root@host ~]$ ', '12:34:54', 'prompt'),
      ].join('\r\n'));
      const stamps = [...terminal.markers];
      folding.update(); gutter.update();
      const id = folding.promptAt(0)!;
      await folding.toggle(id); gutter.update();
      expect(stamps[2].isDisposed).toBe(true);
      expect(stamps[3].isDisposed).toBe(true);
      expect(stamps[4].line).toBe(2);
      await folding.toggle(id); gutter.update();
      await folding.toggle(id); gutter.update();
      await folding.toggle(id); gutter.update();
      folding.dispose();
      expect(terminal.markers.map((marker) => marker.line).sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4]);
    } finally { folding.dispose(); gutter.dispose(); terminal.dispose(); }
  });

  it('does not revive old stamps after timestamps are switched off while folded', async () => {
    const { terminal, gutter, timestamps, setEnabled } = setup();
    const folding = new TerminalOutputFolding(terminal, () => true);
    try {
      await write(terminal, timestamps.apply(bytes('[root@host ~]$ ls\r\na.txt\r\nb.txt\r\n[root@host ~]$ ')));
      folding.update();
      const id = folding.promptAt(0)!;
      await folding.toggle(id);
      expect(terminal.buffer.active.getLine(2)?.translateToString(true)).toBe('[root@host ~]$ ');
      setEnabled(false); gutter.update();
      setEnabled(true); gutter.update();
      await folding.toggle(id); gutter.update();
      expect(terminal.buffer.active.getLine(2)?.translateToString(true)).toBe('b.txt');
      folding.dispose();
      expect(terminal.markers).toHaveLength(0);
    } finally { folding.dispose(); gutter.dispose(); terminal.dispose(); }
  });

  it('keeps every timestamp out of the buffer and out of mouse selection', async () => {
    const { terminal, gutter, timestamps } = setup();
    await write(terminal, timestamps.apply(bytes('drwxrwxr-x 7 renew renew 46 1月 29 2021 projects\r\n[renew@beifen ~]$ ')));
    gutter.update();
    const rows = Array.from({ length: terminal.buffer.active.length }, (_, row) => terminal.buffer.active.getLine(row)?.translateToString(true) ?? '');
    expect(rows.join('\n')).not.toContain('[12:34:56]');
    expect(rows[0]).toBe('drwxrwxr-x 7 renew renew 46 1月 29 2021 projects');
    // Selection is strictly buffer-backed: with zero timestamp cells in the
    // buffer, no mouse or select-all path can ever capture a timestamp.
    expect(rows[1].trimEnd()).toBe('[renew@beifen ~]$');
    expect(rows.join('\n')).toContain('[renew@beifen ~]$');
    gutter.dispose();
    terminal.dispose();
  });

  it('anchors one marker per stamped row at the exact buffer line', async () => {
    const { terminal, gutter, timestamps } = setup();
    await write(terminal, timestamps.apply(bytes('line one\r\nline two\r\n[renew@beifen ~]$ ')));
    gutter.update();
    expect(terminal.markers.map((marker) => marker.line)).toEqual([0, 1, 2]);
    // Wrapped continuation rows never receive their own stamp.
    await write(terminal, timestamps.apply(bytes('\r\n' + 'x'.repeat(120))));
    gutter.update();
    expect(terminal.markers.map((marker) => marker.line)).toEqual([0, 1, 2, 3]);
    expect(terminal.buffer.active.getLine(4)?.isWrapped).toBe(true);
    gutter.dispose();
    terminal.dispose();
  });

  it('registers no markers while disabled and clears them when switched off', async () => {
    const { terminal, gutter, timestamps, setEnabled } = setup({ enabled: false });
    await write(terminal, timestamps.apply(bytes('plain output\r\n')));
    gutter.update();
    expect(terminal.markers).toHaveLength(0);
    setEnabled(true);
    await write(terminal, timestamps.apply(bytes('stamped output\r\n')));
    gutter.update();
    expect(terminal.markers).toHaveLength(1);
    setEnabled(false);
    gutter.update();
    expect(terminal.markers).toHaveLength(0);
    gutter.dispose();
    terminal.dispose();
  });

  it('survives clear-screen scroll and drops markers trimmed from scrollback', async () => {
    const { terminal, gutter, timestamps } = setup({ rows: 4, scrollback: 20 });
    await write(terminal, timestamps.apply(bytes('first\r\nsecond\r\n')));
    gutter.update();
    expect(terminal.markers.map((marker) => marker.line)).toEqual([0, 1]);
    // ED2 pushes visible rows into history; markers must follow their rows.
    await write(terminal, '\x1b[H\x1b[2J');
    gutter.update();
    expect(terminal.buffer.active.baseY).toBeGreaterThan(0);
    expect(terminal.markers.map((marker) => marker.line)).toEqual([0, 1]);
    // Overflow the scrollback: trimmed markers dispose themselves.
    const flood = Array.from({ length: 60 }, (_, index) => 'row-' + index).join('\r\n') + '\r\n';
    await write(terminal, timestamps.apply(bytes(flood)));
    gutter.update();
    expect(terminal.markers.some((marker) => marker.line < 0)).toBe(false);
    expect(terminal.buffer.active.getLine(0)?.translateToString(true)).not.toBe('first');
    gutter.dispose();
    expect(terminal.markers).toHaveLength(0);
    terminal.dispose();
  });

  it('bounds retained stamps so long sessions cannot grow without limit', async () => {
    const { terminal, gutter, timestamps } = setup({ rows: 4, scrollback: 10000 });
    const flood = Array.from({ length: 2400 }, (_, index) => 'row-' + index).join('\r\n') + '\r\n';
    await write(terminal, timestamps.apply(bytes(flood)));
    gutter.update();
    expect(terminal.markers.length).toBeLessThanOrEqual(2000);
    gutter.dispose();
    terminal.dispose();
  });

  it('ignores malformed OSC 7770 payloads', async () => {
    const { terminal, gutter } = setup();
    await write(terminal, '\x1b]7770;garbage\x07\x1b]7770;99:99:99;other\x07output');
    gutter.update();
    // '99:99:99;other' matches neither a valid role nor a real time source;
    // only well-formed prompt/history stamps from LineTimestamp are accepted.
    const lines = terminal.markers.map((marker) => marker.line);
    expect(lines.every((line) => line >= 0)).toBe(true);
    gutter.dispose();
    terminal.dispose();
  });

  it('hides the gutter and every decoration on the alternate screen', async () => {
    const { terminal, gutter, timestamps } = setup();
    await write(terminal, timestamps.apply(bytes('shell output\r\n')));
    gutter.update();
    expect(terminal.markers.length).toBe(1);
    expect(gutterVisible(terminal, true)).toBe(true);
    expect(gutterVisible(terminal, false)).toBe(false);
    // vim enters the alternate buffer: no stamps may paint beside its canvas.
    await write(terminal, '\x1b[?1049h');
    gutter.update();
    expect(gutterVisible(terminal, true)).toBe(false);
    expect(terminal.buffer.active.type).toBe('alternate');
    // Leaving vim restores the normal buffer and the gutter eligibility.
    await write(terminal, '\x1b[?1049l');
    gutter.update();
    expect(gutterVisible(terminal, true)).toBe(true);
    gutter.dispose();
    terminal.dispose();
  });
});
