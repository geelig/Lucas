const encoder = new TextEncoder();
const decoder = new TextDecoder();
import { colorForRole } from './appearance';

function colorText(hex: string, value: string): string {
  const rgb = [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16));
  return `\x1b[38;2;${rgb[0]};${rgb[1]};${rgb[2]}m${value}\x1b[39m`;
}

function hasVisibleText(data: Uint8Array): boolean {
  for (let index = 0; index < data.length; index += 1) {
    const byte = data[index];
    if (byte === 27) {
      if (data[index + 1] === 93) {
        index += 2;
        while (index < data.length && data[index] !== 7) index += 1;
      } else if (data[index + 1] === 91) {
        index += 2;
        while (index < data.length && !(data[index] >= 64 && data[index] <= 126)) index += 1;
      } else index += 1;
      continue;
    }
    if (byte >= 32) return true;
  }
  return false;
}

function isPromptAt(data: Uint8Array, offset: number): boolean {
  const end = data.indexOf(10, offset);
  const line = decoder.decode(data.subarray(offset, end < 0 ? data.length : end));
  const plain = line.replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]/g, '').replace(/\x1b\][^\x07]*\x07/g, '');
  return /[%$#]\s*$/.test(plain);
}

// zsh uses an inverse-% marker, spaces and cursor movement to finish a line
// that had no newline. Put the timestamp before the real prompt, not the marker.
function zshMarkerRange(data: Uint8Array, offset: number): { start: number; end: number } | undefined {
  const remaining = decoder.decode(data.subarray(offset));
  const marker = remaining.indexOf('\x1b[7m%');
  if (marker < 0) return undefined;
  const newline = remaining.indexOf('\n');
  if (newline >= 0 && newline < marker) return undefined;
  const prompt = remaining.indexOf('\x1b[J', marker);
  return prompt < 0 ? undefined : { start: offset + marker, end: offset + prompt + 3 };
}

/** Adds white output timestamps and a red timestamp on the active prompt. */
export class LineTimestamp {
  private lineStart = true;
  constructor(private readonly enabled: () => boolean, private readonly now: () => Date = () => new Date()) {}

  apply(data: Uint8Array): Uint8Array {
    if (!this.enabled()) return data;
    const chunks: Uint8Array[] = [];
    let index = 0;
    while (index < data.length) {
      if (this.lineStart) {
        const marker = zshMarkerRange(data, index);
        if (marker) {
          if (marker.start > index) chunks.push(data.subarray(index, marker.start));
          index = marker.end;
          chunks.push(encoder.encode(colorText(colorForRole('currentTimestamp'), `[${this.now().toLocaleTimeString('zh-CN', { hour12: false })}]`) + ' '));
          this.lineStart = false;
          continue;
        }
        if (!hasVisibleText(data.subarray(index))) {
          chunks.push(data.subarray(index));
          break;
        }
        const role = isPromptAt(data, index) ? 'currentTimestamp' : 'historyTimestamp';
        chunks.push(encoder.encode(colorText(colorForRole(role), `[${this.now().toLocaleTimeString('zh-CN', { hour12: false })}]`) + ' '));
        this.lineStart = false;
      }
      const byte = data[index];
      chunks.push(Uint8Array.of(byte));
      if (byte === 10) this.lineStart = true;
      index += 1;
    }
    const length = chunks.reduce((total, chunk) => total + chunk.length, 0);
    const output = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) { output.set(chunk, offset); offset += chunk.length; }
    return output;
  }
}
