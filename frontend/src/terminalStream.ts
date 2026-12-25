const encoder = new TextEncoder();
const decoder = new TextDecoder();

type TerminalToken = { end: number; kind: 'visible' | 'control' | 'newline' | 'incomplete' };

/** Never split a CSI/OSC/DCS packet when deciding where a line begins. */
function terminalTokenAt(data: Uint8Array, offset: number): TerminalToken {
  const byte = data[offset];
  if (byte === 10) return { end: offset + 1, kind: 'newline' };
  if (byte !== 27) return { end: offset + 1, kind: byte < 32 || byte === 127 ? 'control' : 'visible' };
  if (offset + 1 >= data.length) return { end: data.length, kind: 'incomplete' };
  const introducer = data[offset + 1];
  if (introducer === 91) {
    for (let index = offset + 2; index < data.length; index += 1) {
      if (data[index] >= 64 && data[index] <= 126) return { end: index + 1, kind: 'control' };
    }
    return { end: data.length, kind: 'incomplete' };
  }
  if ([80, 88, 93, 94, 95].includes(introducer)) {
    for (let index = offset + 2; index < data.length; index += 1) {
      if (introducer === 93 && data[index] === 7) return { end: index + 1, kind: 'control' };
      if (data[index] === 27) {
        if (index + 1 >= data.length) return { end: data.length, kind: 'incomplete' };
        if (data[index + 1] === 92) return { end: index + 2, kind: 'control' };
      }
    }
    return { end: data.length, kind: 'incomplete' };
  }
  let index = offset + 1;
  while (index < data.length && data[index] >= 32 && data[index] <= 47) index += 1;
  return index < data.length ? { end: index + 1, kind: 'control' } : { end: data.length, kind: 'incomplete' };
}

function isPromptAt(data: Uint8Array, offset: number): boolean {
  const end = data.indexOf(10, offset);
  const line = decoder.decode(data.subarray(offset, end < 0 ? data.length : end));
  const plain = line.replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]/g, '').replace(/\x1b\][^\x07]*\x07/g, '');
  return /[%$#]\s*$/.test(plain);
}

/** Byte-level pattern search bounded to [from, limit); keeps flood handling linear. */
function indexOfBytes(data: Uint8Array, pattern: number[], from: number, limit: number): number {
  const last = limit - pattern.length;
  outer: for (let index = from; index <= last; index += 1) {
    for (let part = 0; part < pattern.length; part += 1) {
      if (data[index + part] !== pattern[part]) continue outer;
    }
    return index;
  }
  return -1;
}

const ZSH_MARKER = [27, 91, 55, 109, 37]; // ESC [ 7 m %
const ZSH_ERASE = [27, 91, 74]; // ESC [ J

function startsFreshLine(data: Uint8Array, offset: number, end: number, afterCarriageReturn: boolean): boolean {
  if (data[offset] !== 27 || data[offset + 1] !== 91) return false;
  const final = data[end - 1];
  const parameters = decoder.decode(data.subarray(offset + 2, end - 1));
  if (final === 74 && parameters === '2') return true;
  return afterCarriageReturn && (final === 75 || (final === 74 && (parameters === '' || parameters === '0' || parameters === '2')));
}

// Wait for zsh's full-line erase before placing the timestamp. Its padded
// inverse-% marker is non-content and may wrap when the PTY and view widths
// differ, so replace that marker with an explicit cursor/line reset.
function zshMarkerRange(data: Uint8Array, offset: number): { start: number; end: number } | undefined {
  // Search bytes inside the current line only: decoding the whole remaining
  // packet per line made binary floods O(n²) and froze the UI thread.
  const newline = data.indexOf(10, offset);
  const lineEnd = newline < 0 ? data.length : newline;
  const marker = indexOfBytes(data, ZSH_MARKER, offset, lineEnd);
  if (marker < 0) return undefined;
  const prompt = indexOfBytes(data, ZSH_ERASE, marker + ZSH_MARKER.length, lineEnd);
  return prompt < 0 ? undefined : { start: marker, end: prompt + ZSH_ERASE.length };
}

function hasPartialZshMarker(data: Uint8Array, offset: number): boolean {
  if (data.indexOf(10, offset) >= 0) return false;
  return indexOfBytes(data, [27, 91, 55, 109], offset, data.length) >= 0;
}

/**
 * The marker rewrite erases the whole line, so it is only safe when nothing
 * visible would be lost: the lead before the marker must carry no visible
 * cells, and the marker range itself must be pure padding (spaces, carriage
 * returns and CSI packets after the inverse %). Any interleaved keystroke
 * echo (visible text or backspace redraws) disqualifies the rewrite and the
 * bytes pass through natively, exactly as a hardware terminal renders them.
 * Dropping or reordering echo here is what made typed keys vanish.
 */
function zshMarkerRewritable(input: Uint8Array, from: number, marker: { start: number; end: number }): boolean {
  for (let index = from; index < marker.start;) {
    const token = terminalTokenAt(input, index);
    if (token.kind !== 'control' || input[index] === 9) return false;
    // An escape overlapping the marker means the byte pattern is not a real
    // standalone marker; never rewrite in that case.
    if (token.end > marker.start) return false;
    index = token.end;
  }
  for (let index = marker.start + ZSH_MARKER.length; index < marker.end;) {
    const byte = input[index];
    if (byte === 32 || byte === 13) { index += 1; continue; }
    if (byte !== 27 || input[index + 1] !== 91) return false;
    const token = terminalTokenAt(input, index);
    if (token.kind !== 'control') return false;
    index = token.end;
  }
  return true;
}

/**
 * Marks every logical output line with a private OSC 7770 timestamp packet.
 * The packet carries zero terminal cells: the visible `[HH:MM:SS]` gutter is
 * rendered outside the buffer (terminalGutter.ts), so line geometry always
 * matches the PTY width and mouse selection can never reach a timestamp.
 */
export class LineTimestamp {
  private lineStart = true;
  private afterCarriageReturn = false;
  private pendingControl: number[] = [];
  constructor(private readonly enabled: () => boolean, private readonly now: () => Date = () => new Date()) {}

  /** Forget partial-line state after leaving the alternate screen. */
  reset() {
    this.lineStart = true;
    this.afterCarriageReturn = false;
    this.pendingControl = [];
  }

  /** True when a split escape or partial zsh marker is waiting for more bytes. */
  get hasHeld() { return this.pendingControl.length > 0; }

  /** Releases held control bytes unchanged so a split packet never sticks. */
  flushHeld(): Uint8Array {
    const held = Uint8Array.from(this.pendingControl);
    this.pendingControl = [];
    return held;
  }

  private stamp(input: Uint8Array, index: number, time: string, forcedRole?: 'prompt' | 'history'): Uint8Array {
    const role = forcedRole ?? (isPromptAt(input, index) ? 'prompt' : 'history');
    return encoder.encode(`\x1b]7770;${time};${role}\x07`);
  }

  apply(data: Uint8Array): Uint8Array {
    const enabled = this.enabled();
    // Thousands of rows in one packet share its arrival time; repeatedly
    // constructing locale formatters dominated large-output processing.
    const time = enabled ? this.now().toLocaleTimeString('zh-CN', { hour12: false }) : '';
    let input = data;
    if (this.pendingControl.length) {
      input = new Uint8Array(this.pendingControl.length + data.length);
      input.set(this.pendingControl); input.set(data, this.pendingControl.length);
      this.pendingControl = [];
    }
    const chunks: Uint8Array[] = [];
    let index = 0;
    while (index < input.length) {
      if (enabled && this.lineStart) {
        const marker = zshMarkerRange(input, index);
        if (marker && zshMarkerRewritable(input, index, marker)) {
          if (marker.start > index) {
            const lead = input.subarray(index, marker.start);
            chunks.push(lead);
          }
          chunks.push(encoder.encode('\r\x1b[J'));
          // The discarded marker range carries SGR resets (e.g. ESC[27m ESC[0m)
          // that must still reach the terminal, otherwise prompt bold leaks
          // into every later output line. Replay them, minus the marker itself.
          const rangeText = decoder.decode(input.subarray(marker.start + 5, marker.end));
          for (const match of rangeText.matchAll(/\x1b\[[0-9;]*m/g)) {
            chunks.push(encoder.encode(match[0]));
          }
          index = marker.end;
          // The zsh marker sequence is by definition a prompt redraw, even when
          // the prompt text does not end in %/$/# (custom themes).
          chunks.push(this.stamp(input, index, time, 'prompt'));
          this.lineStart = false;
          this.afterCarriageReturn = false;
          continue;
        }
        // A complete but content-carrying marker must pass through natively;
        // only a genuinely partial marker waits for more bytes.
        if (!marker && hasPartialZshMarker(input, index)) {
          this.pendingControl.push(...input.subarray(index));
          break;
        }
      }
      const token = terminalTokenAt(input, index);
      if (token.kind === 'incomplete') {
        this.pendingControl.push(...input.subarray(index));
        break;
      }
      const freshLine = startsFreshLine(input, index, token.end, this.afterCarriageReturn);
      const carriageReturn = token.end === index + 1 && input[index] === 13;
      if (carriageReturn) this.afterCarriageReturn = true;
      else if (freshLine || token.kind === 'visible' || token.kind === 'newline') this.afterCarriageReturn = false;
      if (this.lineStart) {
        // A leading tab is content: the line marker must precede it so the
        // gutter stamp lines up with the first visible row of the output.
        if (token.kind !== 'visible' && input[index] !== 9) {
          chunks.push(input.subarray(index, token.end));
          if (freshLine) this.lineStart = true;
          index = token.end;
          continue;
        }
        if (enabled) chunks.push(this.stamp(input, index, time));
        this.lineStart = false;
      }
      chunks.push(input.subarray(index, token.end));
      if (token.kind === 'newline' || freshLine) this.lineStart = true;
      index = token.end;
    }
    const length = chunks.reduce((total, chunk) => total + chunk.length, 0);
    const output = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) { output.set(chunk, offset); offset += chunk.length; }
    return output;
  }
}
