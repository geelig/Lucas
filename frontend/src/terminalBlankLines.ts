const ESC = 0x1b;

interface Token { end: number; kind: 'visible' | 'sgr' | 'control' | 'incomplete' }

/** Classifies one byte or escape sequence without splitting packets. */
function tokenAt(data: Uint8Array, offset: number): Token {
  const byte = data[offset];
  if (byte !== ESC) return { end: offset + 1, kind: byte >= 32 && byte !== 127 ? 'visible' : 'control' };
  if (offset + 1 >= data.length) return { end: data.length, kind: 'incomplete' };
  const introducer = data[offset + 1];
  if (introducer === 0x5b) {
    for (let index = offset + 2; index < data.length; index += 1) {
      if (data[index] >= 0x40 && data[index] <= 0x7e) {
        return { end: index + 1, kind: data[index] === 0x6d ? 'sgr' : 'control' };
      }
    }
    return { end: data.length, kind: 'incomplete' };
  }
  if ([0x50, 0x58, 0x5d, 0x5e, 0x5f].includes(introducer)) {
    for (let index = offset + 2; index < data.length; index += 1) {
      if (introducer === 0x5d && data[index] === 0x07) return { end: index + 1, kind: 'control' };
      if (data[index] === ESC) {
        if (index + 1 >= data.length) return { end: data.length, kind: 'incomplete' };
        if (data[index + 1] === 0x5c) return { end: index + 2, kind: 'control' };
      }
    }
    return { end: data.length, kind: 'incomplete' };
  }
  let index = offset + 1;
  while (index < data.length && data[index] >= 0x20 && data[index] <= 0x2f) index += 1;
  return index < data.length ? { end: index + 1, kind: 'control' } : { end: data.length, kind: 'incomplete' };
}

/**
 * Collapses consecutive line terminators on the normal screen so banner
 * blank lines (server MOTDs send \r\n\r\n between rows) share the same row
 * pitch as command output. Only empty lines are dropped: any visible byte,
 * cursor movement or erase sequence keeps every following newline intact.
 * Alternate-screen traffic must never pass through here.
 */
export class BlankLineCompactor {
  private pending: number[] = [];
  private pendingCr = false;
  private lineEmpty = false;
  // After cursor movement or erases, newlines are positioning, not banner
  // padding, so they must survive until real content starts a new line.
  private afterControl = false;
  constructor(private readonly enabled: () => boolean) {}

  /** Forget partial state when the screen switches or the shell resets. */
  reset() { this.pending = []; this.pendingCr = false; this.lineEmpty = false; this.afterControl = false; }

  /** True when a carriage return or split escape is waiting for more bytes. */
  get hasHeld() { return this.pendingCr || this.pending.length > 0; }

  /** Releases held bytes unchanged so idle output is never stuck. */
  flush(): Uint8Array {
    const held = this.pendingCr ? [13, ...this.pending] : [...this.pending];
    this.pending = []; this.pendingCr = false;
    return Uint8Array.from(held);
  }

  push(data: Uint8Array): Uint8Array {
    let input = data;
    if (this.pending.length) {
      input = new Uint8Array(this.pending.length + data.length);
      input.set(this.pending); input.set(data, this.pending.length);
      this.pending = [];
    }
    if (!this.enabled()) {
      const held = this.pendingCr ? Uint8Array.of(13) : new Uint8Array(0);
      this.pendingCr = false; this.lineEmpty = false; this.afterControl = false;
      if (!held.length) return input;
      const output = new Uint8Array(held.length + input.length);
      output.set(held); output.set(input, held.length);
      return output;
    }
    const chunks: Uint8Array[] = [];
    let index = 0;
    while (index < input.length) {
      const byte = input[index];
      if (this.pendingCr && byte !== 10) {
        // A lone carriage return is a readline redraw, never a blank line.
        chunks.push(Uint8Array.of(13));
        this.pendingCr = false; this.lineEmpty = false;
      }
      if (byte === 13) { this.pendingCr = true; index += 1; continue; }
      if (byte === 10) {
        if (!this.lineEmpty || this.afterControl) {
          chunks.push(this.pendingCr ? Uint8Array.of(13, 10) : Uint8Array.of(10));
          this.lineEmpty = true;
        }
        this.pendingCr = false;
        index += 1;
        continue;
      }
      const token = tokenAt(input, index);
      if (token.kind === 'incomplete') { this.pending = [...input.subarray(index)]; break; }
      chunks.push(input.subarray(index, token.end));
      if (token.kind === 'visible') { this.lineEmpty = false; this.afterControl = false; }
      else if (token.kind === 'control') { this.lineEmpty = false; this.afterControl = true; }
      index = token.end;
    }
    const length = chunks.reduce((total, chunk) => total + chunk.length, 0);
    const output = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) { output.set(chunk, offset); offset += chunk.length; }
    return output;
  }
}
