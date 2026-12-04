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

  it('keeps the PTY width equal to the view width: stamps occupy zero cells', async () => {
    const viewColumns = 80;
    expect(terminalPtyColumns(viewColumns)).toBe(viewColumns);
    const terminal = new Terminal({ cols: viewColumns, rows: 4 });
    const name = 'directory-with-long-name';
    // A listing that fills the full PTY width must not wrap: the timestamp
    // lives in the element padding, never inside the buffer.
    const listing = 'file'.padEnd(viewColumns - name.length) + name + '\r\n';
    const timestamp = new LineTimestamp(() => true, () => new Date('2026-11-20T12:34:56'));
    await new Promise<void>((resolve) => terminal.write(timestamp.apply(new TextEncoder().encode(listing)), resolve));
    const rows = Array.from({ length: terminal.buffer.active.length }, (_, row) => terminal.buffer.active.getLine(row)?.translateToString(true) ?? '');
    expect(rows[0]).toBe('file'.padEnd(viewColumns - name.length) + name);
    expect(rows.some((line) => line.includes('[12:34:56]'))).toBe(false);
    expect(terminal.buffer.active.getLine(1)?.isWrapped).toBe(false);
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

  it('retries a rejected resize until the session accepts the real size', async () => {
    let calls = 0;
    const resize = vi.fn(async () => {
      calls += 1;
      if (calls < 3) throw new Error('session is not active');
    });
    const sizes = new TerminalPtySizeSync(resize, 0, 5);
    sizes.sync(120, 36);
    await vi.waitFor(() => expect(resize).toHaveBeenCalledTimes(3));
    // A successful retry settles the size: repeats are deduplicated.
    sizes.sync(120, 36);
    await Promise.resolve();
    expect(resize).toHaveBeenCalledTimes(3);
    sizes.dispose();
  });

  it('bounds failed retries and lets a later sync try again', async () => {
    const resize = vi.fn(async () => { throw new Error('session is not active'); });
    const sizes = new TerminalPtySizeSync(resize, 0, 2);
    sizes.sync(90, 30);
    await vi.waitFor(() => expect(resize).toHaveBeenCalledTimes(3));
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(resize).toHaveBeenCalledTimes(3);
    // The failed size is forgotten, so re-syncing the same grid retries.
    sizes.sync(90, 30);
    await vi.waitFor(() => expect(resize).toHaveBeenCalledTimes(6));
    sizes.dispose();
  });

  it('prefers a newer size over retrying an outdated one', async () => {
    const seen: string[] = [];
    let fail = true;
    const resize = vi.fn(async (columns: number, rows: number) => {
      seen.push(columns + 'x' + rows);
      if (fail && columns === 80) throw new Error('session is not active');
      fail = false;
    });
    const sizes = new TerminalPtySizeSync(resize, 50, 3);
    sizes.sync(80, 24);
    await vi.waitFor(() => expect(resize).toHaveBeenCalledTimes(1));
    sizes.sync(100, 30);
    await vi.waitFor(() => expect(seen).toContain('100x30'));
    expect(seen.filter((value) => value === '80x24').length).toBeLessThanOrEqual(1);
    sizes.dispose();
  });
});
