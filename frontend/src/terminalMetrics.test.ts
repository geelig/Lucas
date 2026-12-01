import { describe, expect, it, vi } from 'vitest';
import { Terminal } from '@xterm/xterm';
import { canFitTerminal, refreshTerminalMetrics, TerminalPtySizeSync, terminalPtyColumns } from './terminalMetrics';
import { LineTimestamp } from './terminalStream';

describe('terminal font metrics', () => {
  it('forces fresh character metrics before fitting and repainting', () => {
    const sizes: number[] = [];
    const terminal = {
      options: { fontSize: 13 },
      clearTextureAtlas: vi.fn(),
    };
    const fit = vi.fn(() => sizes.push(terminal.options.fontSize));
    refreshTerminalMetrics(terminal as unknown as Terminal, 13, fit);
    expect(terminal.options.fontSize).toBe(13);
    expect(sizes).toEqual([13]);
    expect(terminal.clearTextureAtlas).toHaveBeenCalledOnce();
    expect(fit).toHaveBeenCalledOnce();
  });

  it('reserves the timestamp and a right safety column without splitting a listing name', async () => {
    const viewColumns = 80;
    const ptyColumns = terminalPtyColumns(viewColumns, true);
    expect(ptyColumns).toBe(68);
    expect(terminalPtyColumns(viewColumns, false)).toBe(79);
    const terminal = new Terminal({ cols: viewColumns, rows: 4 });
    const name = 'directory-with-long-name';
    const listing = 'file'.padEnd(ptyColumns - name.length) + name + '\r\n';
    const timestamp = new LineTimestamp(() => true, () => new Date('2026-11-20T12:34:56'));
    await new Promise<void>((resolve) => terminal.write(timestamp.apply(new TextEncoder().encode(listing)), resolve));
    const rows = Array.from({ length: terminal.buffer.active.length }, (_, row) => terminal.buffer.active.getLine(row)?.translateToString(true) ?? '');
    expect(rows.some((line) => line.includes(name))).toBe(true);
    expect(rows.every((line) => line.length <= viewColumns)).toBe(true);
    terminal.dispose();
  });

  it('does not fit a hidden terminal host to a zero-sized layout', () => {
    expect(canFitTerminal(0, 0)).toBe(false);
    expect(canFitTerminal(800, 0)).toBe(false);
    expect(canFitTerminal(800, 400)).toBe(true);
  });

  it('serializes PTY resizes and keeps only the newest queued size', async () => {
    const pending: { columns: number; rows: number; resolve: () => void }[] = [];
    const resize = vi.fn((columns: number, rows: number) => new Promise<void>((resolve) => pending.push({ columns, rows, resolve })));
    const sizes = new TerminalPtySizeSync(resize);
    sizes.sync(80, 24);
    sizes.sync(81, 24);
    sizes.sync(82, 24);
    expect(resize).toHaveBeenCalledTimes(1);
    expect(pending[0].columns).toBe(80);
    pending[0].resolve();
    await vi.waitFor(() => expect(pending).toHaveLength(2));
    expect(pending[1]).toMatchObject({ columns: 82, rows: 24 });
    pending[1].resolve();
    await Promise.resolve();
    await Promise.resolve();
    sizes.sync(82, 24);
    expect(resize).toHaveBeenCalledTimes(2);
    sizes.dispose();
  });
});
