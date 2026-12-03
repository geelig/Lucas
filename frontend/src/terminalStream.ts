const encoder = new TextEncoder();
const decoder = new TextDecoder();
import { colorForRole, load, type CustomAppearance } from './appearance';

function colorText(hex: string, value: string): string {
  const rgb = [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16));
  return `\x1b[38;2;${rgb[0]};${rgb[1]};${rgb[2]}m${value}\x1b[39m`;
}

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

/** Preserve characters echoed after zsh's padding, before its final erase. */
function realZshInputEcho(rangeText: string): string {
  const paddingEnd = rangeText.lastIndexOf('\r \r');
  if (paddingEnd < 0) return '';
  const tail = rangeText.slice(paddingEnd + 3)
    .replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]/g, '')
    .replace(/\x1b\][^\x07]*\x07/g, '');
  return [...tail].filter((character) => {
    const code = character.codePointAt(0) ?? 0;
    return code >= 32 && code !== 127;
  }).join('');
}

/** Adds historical timestamps and a red timestamp on the active prompt. */
export class LineTimestamp {
  private lineStart = true;
  private afterCarriageReturn = false;
  private pendingControl: number[] = [];
  // Server SGR sequences since the last full reset. The injected timestamp
  // ends with ESC[39m (default fg), which would wipe a server color that was
  // set before the first visible byte of a line, so replay them after it.
  private activeSgr: number[] = [];
  constructor(private readonly enabled: () => boolean, private readonly now: () => Date = () => new Date(), private readonly appearance: () => CustomAppearance = load) {}

  /** Forget partial-line state after leaving the alternate screen. */
  reset() {
    this.lineStart = true;
    this.afterCarriageReturn = false;
    this.pendingControl = [];
    this.activeSgr = [];
  }

  apply(data: Uint8Array): Uint8Array {
    if (!this.enabled()) {
      this.activeSgr = [];
      if (!this.pendingControl.length) return data;
      const pending = Uint8Array.from(this.pendingControl);
      this.pendingControl = [];
      const output = new Uint8Array(pending.length + data.length);
      output.set(pending); output.set(data, pending.length);
      return output;
    }
    let input = data;
    if (this.pendingControl.length) {
      input = new Uint8Array(this.pendingControl.length + data.length);
      input.set(this.pendingControl); input.set(data, this.pendingControl.length);
      this.pendingControl = [];
    }
    const chunks: Uint8Array[] = [];
    let zshEcho = '';
    let index = 0;
    while (index < input.length) {
      if (this.lineStart) {
        const marker = zshMarkerRange(input, index);
        if (marker) {
          if (marker.start > index) {
            const lead = input.subarray(index, marker.start);
            for (const match of decoder.decode(lead).matchAll(/\x1b\[([0-9;]*)m/g)) {
              if (match[1] === '' || match[1] === '0') this.activeSgr = [];
              else this.activeSgr.push(...encoder.encode(match[0]));
            }
            chunks.push(lead);
          }
          chunks.push(encoder.encode('\r\x1b[J'));
          // The discarded marker range carries SGR resets (e.g. ESC[27m ESC[0m)
          // that must still reach the terminal, otherwise prompt bold leaks
          // into every later output line. Replay them, minus the marker itself.
          const rangeText = decoder.decode(input.subarray(marker.start + 5, marker.end));
          zshEcho = realZshInputEcho(rangeText);
          for (const match of rangeText.matchAll(/\x1b\[[0-9;]*m/g)) {
            if (match[0] === '\x1b[m' || match[0] === '\x1b[0m') this.activeSgr = [];
            else {
              this.activeSgr.push(...encoder.encode(match[0]));
              if (this.activeSgr.length > 8192) this.activeSgr = [];
            }
            chunks.push(encoder.encode(match[0]));
          }
          index = marker.end;
          chunks.push(encoder.encode(colorText(colorForRole('currentTimestamp', this.appearance()), `[${this.now().toLocaleTimeString('zh-CN', { hour12: false })}]`) + ' '));
          if (this.activeSgr.length) chunks.push(Uint8Array.from(this.activeSgr));
          this.lineStart = false;
          this.afterCarriageReturn = false;
          continue;
        }
        if (hasPartialZshMarker(input, index)) {
          this.pendingControl.push(...input.subarray(index));
          break;
        }
      }
      const token = terminalTokenAt(input, index);
      if (token.kind === 'incomplete') {
        this.pendingControl.push(...input.subarray(index));
        break;
      }
      if (input[index] === 27 && input[index + 1] === 91 && input[token.end - 1] === 109) {
        const parameters = decoder.decode(input.subarray(index + 2, token.end - 1));
        if (parameters === '' || parameters === '0') this.activeSgr = [];
        else {
          for (let byte = index; byte < token.end; byte += 1) this.activeSgr.push(input[byte]);
          if (this.activeSgr.length > 8192) this.activeSgr = [];
        }
      }
      const freshLine = startsFreshLine(input, index, token.end, this.afterCarriageReturn);
      const carriageReturn = token.end === index + 1 && input[index] === 13;
      if (carriageReturn) this.afterCarriageReturn = true;
      else if (freshLine || token.kind === 'visible' || token.kind === 'newline') this.afterCarriageReturn = false;
      if (this.lineStart) {
        // A leading tab is content: it must stay behind the timestamp,
        // otherwise cat/script output shows the stamp after the indentation.
        if (token.kind !== 'visible' && input[index] !== 9) {
          chunks.push(input.subarray(index, token.end));
          if (freshLine) this.lineStart = true;
          index = token.end;
          continue;
        }
        const role = isPromptAt(input, index) ? 'currentTimestamp' : 'historyTimestamp';
        chunks.push(encoder.encode(colorText(colorForRole(role, this.appearance()), `[${this.now().toLocaleTimeString('zh-CN', { hour12: false })}]`) + ' '));
        if (this.activeSgr.length) chunks.push(Uint8Array.from(this.activeSgr));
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
    if (zshEcho) {
      const echo = encoder.encode(zshEcho);
      const withEcho = new Uint8Array(output.length + echo.length);
      withEcho.set(output); withEcho.set(echo, output.length);
      return withEcho;
    }
    return output;
  }
}
