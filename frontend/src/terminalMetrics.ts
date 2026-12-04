import type { Terminal } from '@xterm/xterm';

// Timestamps are painted in the element's left padding (terminalGutter.ts),
// never injected into the buffer, so the PTY width equals the view width
// exactly and server-side listings can never wrap a column early.
export function terminalPtyColumns(viewColumns: number): number {
  return Math.max(2, viewColumns);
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
  private attempts = 0;
  private retryTimer?: ReturnType<typeof setTimeout>;
  private retryWake?: () => void;

  constructor(
    private readonly resize: (columns: number, rows: number) => Promise<void>,
    private readonly retryDelayMs = 500,
    private readonly maxRetries = 3,
  ) {}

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
        this.attempts = 0;
      } catch {
        // The backend rejects resizes while a session is still connecting;
        // retry a few times so the first real size is never silently lost.
        if (this.disposed) break;
        if (this.pending) { this.attempts = 0; continue; }
        if (this.attempts < this.maxRetries) {
          this.attempts += 1;
          this.pending = request;
          await new Promise<void>((resolve) => {
            this.retryWake = resolve;
            this.retryTimer = setTimeout(resolve, this.retryDelayMs);
          });
          this.retryWake = undefined;
          this.retryTimer = undefined;
          continue;
        }
        this.attempts = 0;
        if (this.latestKey === request.key) this.latestKey = '';
      }
    }
    this.active = false;
  }

  dispose() {
    this.disposed = true;
    this.pending = undefined;
    if (this.retryTimer !== undefined) clearTimeout(this.retryTimer);
    this.retryWake?.();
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
