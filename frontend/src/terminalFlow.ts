/**
 * Output flood control: interactive bytes are written immediately, but a
 * sustained flood (cat of a huge/binary file) is queued and drained in small
 * budgeted slices so the UI thread stays responsive and Ctrl+C works. When
 * the backlog passes the high-water mark the oldest queued bytes are dropped
 * (the newest tail is kept) and one summary notice is emitted once the flood
 * subsides.
 */
export interface FlowFlags {
  /** Replay bytes must never re-answer old OSC color queries. */
  replay?: boolean;
  /** Non-protocol bytes emitted by the zmodem handler keep their own path. */
  zmodem?: boolean;
}

export interface TerminalFlowOptions {
  write: (bytes: Uint8Array, flags: FlowFlags) => void;
  schedule?: (callback: () => void) => number;
  cancel?: (handle: number) => void;
  /** Maximum bytes written per drain tick. */
  budgetBytes?: number;
  /** Backlog above this many bytes starts dropping the oldest queued data. */
  highWaterBytes?: number;
  /** After a drop, keep roughly this many newest bytes queued. */
  keepBytes?: number;
  notice?: (skipped: number) => Uint8Array;
  interruptNotice?: (discarded: number) => Uint8Array;
  /** Injectable clock for tests. */
  now?: () => number;
  /** Pushes arriving within this window after a write are queued, not written. */
  intervalMs?: number;
}

// A dropped middle can leave the parser inside a CSI/OSC/DCS packet; ESC \
// terminates any of them and ESC[0m clears leaked attributes before resuming.
const RESYNC = new TextEncoder().encode('\x1b\\\x1b[0m');

const defaultNotice = (skipped: number): Uint8Array => new TextEncoder().encode(
  `\x1b\\\x1b[0m\r\n\x1b[33m[输出过快，已跳过 ${skipped.toLocaleString('zh-CN')} 字节，按 Ctrl+C 可中断命令]\x1b[0m\r\n`,
);

const defaultInterruptNotice = (discarded: number): Uint8Array => new TextEncoder().encode(
  `\x1b\\\x1b[0m\r\n\x1b[33m[已中断输出，丢弃 ${discarded.toLocaleString('zh-CN')} 字节未显示内容]\x1b[0m\r\n`,
);

interface QueuedChunk { bytes: Uint8Array; flags: FlowFlags }

export class TerminalOutputFlow {
  private queue: QueuedChunk[] = [];
  private head = 0;
  private queuedBytes = 0;
  private skipped = 0;
  private timer: number | undefined;
  private disposed = false;
  private needResync = false;
  private lastWriteAt = Number.NEGATIVE_INFINITY;
  private readonly now: () => number;
  private readonly interval: number;
  private readonly budget: number;
  private readonly highWater: number;
  private readonly keep: number;
  private readonly schedule: (callback: () => void) => number;
  private readonly cancel: (handle: number) => void;
  private readonly notice: (skipped: number) => Uint8Array;
  private readonly interruptNotice: (discarded: number) => Uint8Array;

  constructor(private readonly options: TerminalFlowOptions) {
    this.budget = options.budgetBytes ?? 64 * 1024;
    this.highWater = options.highWaterBytes ?? 2 * 1024 * 1024;
    this.keep = Math.min(options.keepBytes ?? 256 * 1024, this.highWater);
    this.schedule = options.schedule ?? ((callback) => setTimeout(callback, 16) as unknown as number);
    this.cancel = options.cancel ?? ((handle) => clearTimeout(handle));
    this.notice = options.notice ?? defaultNotice;
    this.interruptNotice = options.interruptNotice ?? defaultInterruptNotice;
    this.now = options.now ?? (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()));
    this.interval = options.intervalMs ?? 16;
  }

  get pendingBytes(): number { return this.queuedBytes; }
  get skippedBytes(): number { return this.skipped; }
  private get hasQueued(): boolean { return this.head < this.queue.length; }

  private pop() {
    this.head += 1;
    if (this.head === this.queue.length) { this.queue = []; this.head = 0; }
    // Amortize compaction and retain O(1) pops without keeping a large,
    // permanently sparse prefix of already-written chunks alive.
    else if (this.head >= 1024 && this.head * 2 >= this.queue.length) {
      this.queue = this.queue.slice(this.head);
      this.head = 0;
    }
  }

  push(bytes: Uint8Array, flags: FlowFlags = {}) {
    if (this.disposed || !bytes.length) return;
    // Interactive traffic (echo, prompts, vim) keeps the zero-latency path;
    // packets arriving back-to-back within one frame are a flood and queue up.
    const now = this.now();
    if (!this.hasQueued && this.timer === undefined && now - this.lastWriteAt >= this.interval) {
      this.lastWriteAt = now;
      this.options.write(bytes, flags);
      return;
    }
    this.queue.push({ bytes, flags });
    this.queuedBytes += bytes.length;
    this.trim();
    this.ensureScheduled();
  }

  private trim() {
    if (this.queuedBytes <= this.highWater) return;
    this.needResync = true;
    while (this.hasQueued && this.queuedBytes > this.keep) {
      const head = this.queue[this.head];
      const excess = this.queuedBytes - this.keep;
      if (head.bytes.length <= excess) {
        this.pop();
        this.queuedBytes -= head.bytes.length;
        this.skipped += head.bytes.length;
      } else {
        head.bytes = head.bytes.subarray(excess);
        this.queuedBytes -= excess;
        this.skipped += excess;
      }
    }
  }

  private ensureScheduled() {
    if (this.timer !== undefined || this.disposed) return;
    this.timer = this.schedule(() => { this.timer = undefined; this.drain(); });
  }

  private drain() {
    if (this.disposed) return;
    this.lastWriteAt = this.now();
    if (this.needResync) { this.needResync = false; this.options.write(RESYNC, {}); }
    let budget = this.budget;
    while (budget > 0 && this.hasQueued) {
      const head = this.queue[this.head];
      if (head.bytes.length <= budget) {
        this.pop();
        this.queuedBytes -= head.bytes.length;
        budget -= head.bytes.length;
        this.options.write(head.bytes, head.flags);
      } else {
        this.options.write(head.bytes.subarray(0, budget), head.flags);
        head.bytes = head.bytes.subarray(budget);
        this.queuedBytes -= budget;
        budget = 0;
      }
    }
    if (!this.hasQueued && this.skipped > 0) {
      const skipped = this.skipped;
      this.skipped = 0;
      this.options.write(this.notice(skipped), {});
    }
    if (this.hasQueued) this.ensureScheduled();
  }

  dispose() {
    this.disposed = true;
    if (this.timer !== undefined) this.cancel(this.timer);
    this.timer = undefined;
    this.queue = [];
    this.head = 0;
    this.queuedBytes = 0;
    this.skipped = 0;
  }

  /** Ctrl+C: drop the whole backlog at once so the prompt returns immediately. */
  interrupt() {
    if (this.disposed) return;
    const discarded = this.queuedBytes + this.skipped;
    this.queue = [];
    this.head = 0;
    this.queuedBytes = 0;
    this.skipped = 0;
    this.needResync = false;
    if (this.timer !== undefined) { this.cancel(this.timer); this.timer = undefined; }
    if (discarded > 0) this.options.write(this.interruptNotice(discarded), {});
  }
}
