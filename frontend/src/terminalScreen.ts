const ESC = 0x1b;
const ALT_MODES = ['?1049', '?1047', '?47'].map((mode) => Array.from(mode).map((character) => character.charCodeAt(0)));

function hasAlternateMode(data: Uint8Array, start: number, end: number): boolean {
  let parameterStart = start;
  for (let index = start; index <= end; index += 1) {
    if (index !== end && data[index] !== 59) continue;
    if (ALT_MODES.some((mode) => mode.length === index - parameterStart && mode.every((byte, offset) => data[parameterStart + offset] === byte))) return true;
    parameterStart = index + 1;
  }
  return false;
}

export interface ScreenSegment {
  /** Bytes that must reach xterm untouched (alternate-screen traffic). */
  direct: boolean;
  /** First normal segment after leaving the alternate screen. */
  fresh: boolean;
  bytes: Uint8Array;
}

/**
 * Tracks alternate-screen mode (?47/?1047/?1049) across packet boundaries and
 * splits output into ordered segments so full-screen programs (vim, top,
 * less) receive their bytes untouched while shell output keeps timestamps.
 */
export class AlternateScreenTracker {
  private active = false;
  private exited = false;
  private pending: number[] = [];
  private queries: OscColorQuery[] = [];

  get isActive() { return this.active; }

  /** Drains OSC 10/11/12 color queries seen since the last call. */
  takeQueries(): OscColorQuery[] {
    const found = this.queries;
    this.queries = [];
    return found;
  }

  split(data: Uint8Array): ScreenSegment[] {
    let input = data;
    if (this.pending.length) {
      input = new Uint8Array(this.pending.length + data.length);
      input.set(this.pending);
      input.set(data, this.pending.length);
      this.pending = [];
    }
    const segments: ScreenSegment[] = [];
    let segmentStart = 0;
    const pushSegment = (end: number, direct: boolean) => {
      if (end <= segmentStart) return;
      const fresh = !direct && this.exited;
      if (fresh) this.exited = false;
      segments.push({ direct, fresh, bytes: input.subarray(segmentStart, end) });
      segmentStart = end;
    };
    let index = 0;
    let consumed = 0;
    while (index < input.length) {
      if (input[index] !== ESC) { index += 1; consumed = index; continue; }
      if (index + 1 >= input.length) { this.pending = [...input.subarray(index)]; break; }
      const introducer = input[index + 1];
      if (introducer === 0x5b) {
        let end = index + 2;
        while (end < input.length && !(input[end] >= 0x40 && input[end] <= 0x7e)) end += 1;
        if (end >= input.length) { this.pending = [...input.subarray(index)]; break; }
        const final = input[end];
        if (final === 0x68 || final === 0x6c) {
          // Compare parameters as bytes: spreading an untrusted CSI body into
          // function arguments throws RangeError on sufficiently large input.
          if (hasAlternateMode(input, index + 2, end)) {
            if (final === 0x68 && !this.active) {
              pushSegment(index, false);
              this.active = true;
              segmentStart = index;
            } else if (final === 0x6c && this.active) {
              pushSegment(end + 1, true);
              this.active = false;
              this.exited = true;
              segmentStart = end + 1;
            }
          }
        }
        index = end + 1;
        consumed = index;
        continue;
      }
      if ([0x50, 0x58, 0x5d, 0x5e, 0x5f].includes(introducer)) {
        let end = index + 2;
        let complete = false;
        while (end < input.length) {
          if (introducer === 0x5d && input[end] === 0x07) { end += 1; complete = true; break; }
          if (input[end] === ESC) {
            if (end + 1 >= input.length) break;
            if (input[end + 1] === 0x5c) { end += 2; complete = true; break; }
          }
          end += 1;
        }
        if (!complete) { this.pending = [...input.subarray(index)]; break; }
        if (introducer === 0x5d && end - index <= 32) {
          const terminatorLength = input[end - 1] === 0x07 ? 1 : 2;
          const payload = String.fromCharCode(...input.subarray(index + 2, end - terminatorLength));
          const query = /^(10|11|12);\?$/.exec(payload);
          if (query) this.queries.push({ code: Number(query[1]), st: terminatorLength === 2 });
        }
        index = end;
        consumed = index;
        continue;
      }
      let end = index + 1;
      while (end < input.length && input[end] >= 0x20 && input[end] <= 0x2f) end += 1;
      if (end >= input.length) { this.pending = [...input.subarray(index)]; break; }
      index = end + 1;
      consumed = index;
    }
    pushSegment(consumed, this.active);
    return segments;
  }
}

interface SemanticLike { push(data: Uint8Array): Uint8Array; flush(): Uint8Array; readonly hasPending: boolean }
interface TimestampLike { apply(data: Uint8Array): Uint8Array; reset(): void; readonly hasHeld: boolean; flushHeld(): Uint8Array }
interface BlankLineLike { push(data: Uint8Array): Uint8Array; flush(): Uint8Array; reset(): void; readonly hasHeld: boolean }

/**
 * Routes terminal output: alternate-screen bytes pass through byte-for-byte,
 * normal bytes keep semantic colors and timestamps. Buffered shell text is
 * landed on the normal screen before any full-screen program takes over.
 */
export class FullScreenGuard {
  readonly tracker = new AlternateScreenTracker();
  constructor(private readonly semantic: SemanticLike, private readonly timestamps: TimestampLike, private readonly blankLines?: BlankLineLike) {}

  get isActive() { return this.tracker.isActive; }

  /** True when partial output is waiting for either more bytes or an idle flush. */
  get hasHeld() { return this.semantic.hasPending || this.timestamps.hasHeld || (this.blankLines?.hasHeld ?? false); }

  /** Lands held bytes after a short idle so prompts and redraws never stick. */
  flushIdle(): Uint8Array[] {
    const chunks: Uint8Array[] = [];
    const held = this.blankLines?.flush();
    if (held && held.length) {
      const colored = this.semantic.push(held);
      if (colored.length) chunks.push(this.timestamps.apply(colored));
    }
    if (this.semantic.hasPending) {
      const flushed = this.timestamps.apply(this.semantic.flush());
      if (flushed.length) chunks.push(flushed);
    }
    // A split escape or partial zsh marker held by the timestamp stage must
    // also land: without this, single-character echoes could stick until the
    // next output arrived (typed characters seemingly swallowed).
    if (this.timestamps.hasHeld) {
      const held = this.timestamps.flushHeld();
      if (held.length) chunks.push(held);
    }
    return chunks;
  }

  route(bytes: Uint8Array): Uint8Array[] {
    const chunks: Uint8Array[] = [];
    for (const segment of this.tracker.split(bytes)) {
      if (segment.direct) {
        if (this.semantic.hasPending) {
          const flushed = this.timestamps.apply(this.semantic.flush());
          if (flushed.length) chunks.push(flushed);
        }
        const held = this.blankLines?.flush();
        if (held && held.length) chunks.push(held);
        chunks.push(segment.bytes);
        continue;
      }
      if (segment.fresh) { this.timestamps.reset(); this.blankLines?.reset(); }
      const compacted = this.blankLines ? this.blankLines.push(segment.bytes) : segment.bytes;
      if (!compacted.length) continue;
      const colored = this.semantic.push(compacted);
      if (colored.length) chunks.push(this.timestamps.apply(colored));
    }
    return chunks;
  }
}

export interface OscColorQuery {
  /** OSC color slot: 10 foreground, 11 background, 12 cursor. */
  code: number;
  /** True when the query used ST (ESC \) instead of BEL as terminator. */
  st: boolean;
}

const oscChannel = (hex: string): string => {
  const value = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(hex.trim());
  if (!value) return '0000';
  const digits = value[1].length === 3 ? value[1].replace(/./g, (ch) => ch + ch) : value[1];
  return digits.toLowerCase();
};

/**
 * Answers a Vim/terminal OSC color query with the current appearance so Vim
 * detects the real background instead of falling back to light colors.
 */
export function oscColorResponse(query: OscColorQuery, colors: { foreground: string; background: string }): string {
  const hex = query.code === 11 ? colors.background : colors.foreground;
  const channel = oscChannel(hex);
  const rgb = `${channel.slice(0, 2).repeat(2)}/${channel.slice(2, 4).repeat(2)}/${channel.slice(4, 6).repeat(2)}`;
  return `\x1b]${query.code};rgb:${rgb}${query.st ? '\x1b\\' : '\x07'}`;
}
