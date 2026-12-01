import type { Terminal } from '@xterm/xterm';

// '[HH:MM:SS] ' occupies eleven cells. The remote shell must lay out its
// columns in the remaining width, otherwise an injected timestamp can push
// the last filename through xterm's right edge and split it across rows.
const TIMESTAMP_COLUMNS = 11;
const RIGHT_SAFETY_COLUMNS = 1;

export function terminalPtyColumns(viewColumns: number, showTimestamps: boolean): number {
  return Math.max(2, viewColumns - RIGHT_SAFETY_COLUMNS - (showTimestamps ? TIMESTAMP_COLUMNS : 0));
}

export function canFitTerminal(width: number, height: number): boolean {
  return width >= 2 && height >= 2;
}

type SizeRequest = { columns: number; rows: number; key: string };

/** Coalesce drag bursts and never let an older async resize win the race. */
export class TerminalPtySizeSync {
  private latestKey = '';
  private pending?: SizeRequest;
  private active = false;
  private disposed = false;

  constructor(private readonly resize: (columns: number, rows: number) => Promise<void>) {}

  sync(columns: number, rows: number) {
    if (this.disposed) return;
    const key = `${columns}:${rows}`;
    if (key === this.latestKey) return;
    this.latestKey = key;
    this.pending = { columns, rows, key };
    if (this.active) return;
    this.active = true;
    void this.flush();
  }

  private async flush() {
    while (!this.disposed && this.pending) {
      const request = this.pending;
      this.pending = undefined;
      try {
        await this.resize(request.columns, request.rows);
      } catch {
        if (this.latestKey === request.key) this.latestKey = '';
      }
    }
    this.active = false;
  }

  dispose() {
    this.disposed = true;
    this.pending = undefined;
  }
}

export function refreshTerminalMetrics(term: Terminal, fontSize: number, fit: () => void) {
  // Force a real cell measurement after fonts finish loading; fit() alone
  // reuses the old metrics when the terminal dimensions have not changed.
  const size = term.options.fontSize ?? fontSize;
  term.options.fontSize = size + 0.001;
  term.options.fontSize = size;
  fit();
  term.clearTextureAtlas();
}
