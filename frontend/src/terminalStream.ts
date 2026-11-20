const encoder = new TextEncoder();

function hasVisibleText(data: Uint8Array): boolean {
  for (let index = 0; index < data.length; index += 1) {
    const byte = data[index];
    if (byte === 27) {
      // Skip CSI / OSC and other escape-only packets at a line boundary.
      if (data[index + 1] === 93) {
        index += 2;
        while (index < data.length && data[index] !== 7) index += 1;
      } else if (data[index + 1] === 91) {
        index += 2;
        while (index < data.length && !(data[index] >= 64 && data[index] <= 126)) index += 1;
      } else {
        index += 1;
      }
      continue;
    }
    if (byte >= 32 || byte >= 128) return true;
  }
  return false;
}

/** Adds one timestamp per logical output line, including lines split across packets. */
export class LineTimestamp {
  private lineStart = true;
  constructor(private readonly enabled: () => boolean, private readonly now: () => Date = () => new Date()) {}

  apply(data: Uint8Array): Uint8Array {
    if (!this.enabled()) return data;
	// zsh's inverse-% partial-line marker is prompt control output, not a
	// printable line. Leave the whole packet untouched so no orphan time row
	// appears before the prompt.
	if (this.lineStart && new TextDecoder().decode(data).includes('\x1b[7m%')) return data;
    if (this.lineStart && !hasVisibleText(data)) {
      if (data.includes(10)) this.lineStart = true;
      return data;
    }
    const chunks: Uint8Array[] = [];
    for (const byte of data) {
      if (this.lineStart) {
        const stamp = this.now().toLocaleTimeString('zh-CN', { hour12: false });
        chunks.push(encoder.encode(`\x1b[91m[${stamp}]\x1b[39m `));
        this.lineStart = false;
      }
      chunks.push(Uint8Array.of(byte));
      if (byte === 10) this.lineStart = true;
    }
    const length = chunks.reduce((total, chunk) => total + chunk.length, 0);
    const output = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) { output.set(chunk, offset); offset += chunk.length; }
    return output;
  }
}
