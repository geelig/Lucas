export const DEFAULT_HIGH_RISK_RULES = [
  'rm', 'mv', 'dd', 'mkfs', 'fdisk', 'shutdown', 'reboot', 'halt', 'poweroff',
  'kill -9', 'pkill -9', 'killall -9', 'chmod -R /', 'chown -R /',
].join('\n');

const executableName = (value: string) => value.split('/').pop() || value;

function shellWords(input: string): string[] {
  return (input.match(/"(?:\\.|[^"\\])*"|'[^']*'|\S+/g) ?? []).map((word) => {
    if (word.length >= 2 && ((word.startsWith('"') && word.endsWith('"')) || (word.startsWith("'") && word.endsWith("'")))) return word.slice(1, -1);
    return word;
  });
}

// Options which consume the following word. Attached forms (-uroot) and long
// --user=root forms are handled by the generic option path below.
const sudoOptionsWithValues = new Set([
  '-u', '--user', '-g', '--group', '-h', '--host', '-p', '--prompt',
  '-C', '--close-from', '-R', '--chroot', '-D', '--chdir', '-T', '--command-timeout',
]);

function normalizeCommand(input: string): string {
  const words = shellWords(input.trim());
  let index = 0;
  while (index < words.length) {
    const executable = executableName(words[index]).toLowerCase();
    if (executable === 'command' || executable === 'builtin') {
      index += 1;
      while (index < words.length && words[index].startsWith('-')) index += 1;
      continue;
    }
    if (executable !== 'sudo') break;
    index += 1;
    while (index < words.length && words[index].startsWith('-')) {
      if (words[index] === '--') { index += 1; break; }
      index += sudoOptionsWithValues.has(words[index]) ? 2 : 1;
    }
  }
  if (index >= words.length) return '';
  return [executableName(words[index]), ...words.slice(index + 1)].join(' ').replace(/\s+/g, ' ').toLowerCase();
}

/** Extract a balanced command substitution without treating quoted ')' as its end. */
function substitutionAt(input: string, start: number): { body: string; end: number } | undefined {
  let quote = '';
  let depth = 1;
  for (let index = start; index < input.length; index += 1) {
    const character = input[index];
    if (character === '\\') { index += 1; continue; }
    if (quote) {
      if (character === quote) quote = '';
      continue;
    }
    if (character === "'" || character === '"') { quote = character; continue; }
    if (character === '$' && input[index + 1] === '(') { depth += 1; index += 1; continue; }
    if (character !== ')') continue;
    depth -= 1;
    if (depth === 0) return { body: input.slice(start, index), end: index + 1 };
  }
  return undefined;
}

/** Split only at shell operators which actually introduce another command. */
function commandParts(input: string, depth = 0): string[] {
  if (depth > 32) return [];
  const parts: string[] = [];
  let quote = '';
  let start = 0;
  for (let index = 0; index < input.length; index += 1) {
    const character = input[index];
    if (character === '\\') { index += 1; continue; }
    if (quote === "'") {
      if (character === "'") quote = '';
      continue;
    }
    if (character === '"') { quote = quote ? '' : '"'; continue; }
    if (!quote && character === "'") { quote = character; continue; }
    if (character === '$' && input[index + 1] === '(') {
      const substitution = substitutionAt(input, index + 2);
      if (substitution) {
        parts.push(...commandParts(substitution.body, depth + 1));
        index = substitution.end - 1;
        continue;
      }
    }
    if (quote) continue;
    if (character === '\r' || character === '\n' || character === ';' || character === '|' || character === '&') {
      parts.push(input.slice(start, index));
      if ((character === '|' || character === '&') && input[index + 1] === character) index += 1;
      if (character === '\r' && input[index + 1] === '\n') index += 1;
      start = index + 1;
    }
  }
  parts.push(input.slice(start));
  return parts;
}

export function findHighRiskCommand(input: string, rules = DEFAULT_HIGH_RISK_RULES): string | undefined {
  const patterns = rules.split('\n').map((rule) => rule.trim().replace(/\s+/g, ' ').toLowerCase()).filter((rule) => rule && !rule.startsWith('#'));
  for (const part of commandParts(input)) {
    const command = normalizeCommand(part);
    if (patterns.some((rule) => command === rule || command.startsWith(`${rule} `))) return part.trim();
  }
  return undefined;
}

export function isMultiLinePaste(input: string): boolean {
  return input.length > 1 && /[\r\n]/.test(input) && input.trim().length > 0;
}

export function unbracketTerminalPaste(input: string): string {
  const start = '\x1b[200~';
  const end = '\x1b[201~';
  return input.startsWith(start) && input.endsWith(end) ? input.slice(start.length, -end.length) : input;
}

const previousCharacter = (value: string, cursor: number): number => {
  const code = value.charCodeAt(cursor - 1);
  return cursor >= 2 && code >= 0xdc00 && code <= 0xdfff && /[\uD800-\uDBFF]/.test(value[cursor - 2]) ? 2 : 1;
};

const nextCharacter = (value: string, cursor: number): number => {
  const code = value.charCodeAt(cursor);
  return code >= 0xd800 && code <= 0xdbff && /[\uDC00-\uDFFF]/.test(value[cursor + 1]) ? 2 : 1;
};

/** Tracks the shell's editable line instead of appending cursor keys as text. */
export class TerminalInputTracker {
  private buffer = '';
  private cursor = 0;

  get value(): string { return this.buffer; }

  reset() { this.buffer = ''; this.cursor = 0; }

  private bounds(): { start: number; end: number } {
    const before = this.buffer.slice(0, this.cursor);
    const start = Math.max(before.lastIndexOf('\r'), before.lastIndexOf('\n')) + 1;
    const after = this.buffer.slice(this.cursor).search(/[\r\n]/);
    return { start, end: after < 0 ? this.buffer.length : this.cursor + after };
  }

  private insert(text: string) {
    this.buffer = this.buffer.slice(0, this.cursor) + text + this.buffer.slice(this.cursor);
    this.cursor += text.length;
  }

  private backspace() {
    const { start } = this.bounds();
    if (this.cursor <= start) return;
    const length = previousCharacter(this.buffer, this.cursor);
    this.buffer = this.buffer.slice(0, this.cursor - length) + this.buffer.slice(this.cursor);
    this.cursor -= length;
  }

  private remove(forward: boolean) {
    const { end } = this.bounds();
    if (forward) {
      if (this.cursor >= end) return;
      const length = nextCharacter(this.buffer, this.cursor);
      this.buffer = this.buffer.slice(0, this.cursor) + this.buffer.slice(this.cursor + length);
    } else this.backspace();
  }

  private wordLeft() {
    const { start } = this.bounds();
    let cursor = this.cursor;
    while (cursor > start && /\s/.test(this.buffer[cursor - 1])) cursor -= 1;
    while (cursor > start && !/\s/.test(this.buffer[cursor - 1])) cursor -= 1;
    this.cursor = cursor;
  }

  private wordRight() {
    const { end } = this.bounds();
    let cursor = this.cursor;
    while (cursor < end && /\s/.test(this.buffer[cursor])) cursor += 1;
    while (cursor < end && !/\s/.test(this.buffer[cursor])) cursor += 1;
    this.cursor = cursor;
  }

  private complete(): string[] {
    const lines = this.buffer.split(/\r\n|\r|\n/);
    this.reset();
    return lines;
  }

  /** Insert a bracketed paste literally; its newlines execute on a later Enter. */
  paste(text: string) { this.insert(text); }

  /** Apply terminal input and return lines completed by real CR/LF input. */
  consume(data: string): string[] {
    const lines: string[] = [];
    let index = 0;
    while (index < data.length) {
      const character = data[index];
      if (character === '\r' || character === '\n') {
        lines.push(...this.complete());
        if (character === '\r' && data[index + 1] === '\n') index += 1;
        index += 1;
        continue;
      }
      if (character === '\x1b') {
        const rest = data.slice(index);
        const control = /^\x1b(?:\[[0-9;]*[A-Za-z~]|O.)/.exec(rest)?.[0];
        if (control) {
          const { start, end } = this.bounds();
          if (/^(?:\x1b\[H|\x1b\[1~|\x1bOH)$/.test(control)) this.cursor = start;
          else if (/^(?:\x1b\[F|\x1b\[4~|\x1bOF)$/.test(control)) this.cursor = end;
          else if (/^\x1b\[(?:1;5|5)?D$/.test(control)) { if (control.includes(';5') || control === '\x1b[5D') this.wordLeft(); else this.cursor = Math.max(start, this.cursor - previousCharacter(this.buffer, this.cursor)); }
          else if (/^\x1b\[(?:1;5|5)?C$/.test(control)) { if (control.includes(';5') || control === '\x1b[5C') this.wordRight(); else this.cursor = Math.min(end, this.cursor + nextCharacter(this.buffer, this.cursor)); }
          else if (control === '\x1b[3~') this.remove(true);
          index += control.length;
          continue;
        }
        if (rest.startsWith('\x1bb')) { this.wordLeft(); index += 2; continue; }
        if (rest.startsWith('\x1bf')) { this.wordRight(); index += 2; continue; }
        index += 1;
        continue;
      }
      const code = data.charCodeAt(index);
      if (code === 8 || code === 127) { this.backspace(); index += 1; continue; }
      if (code === 1 || code === 5) { this.cursor = code === 1 ? this.bounds().start : this.bounds().end; index += 1; continue; }
      if (code === 21 || code === 11) {
        const { start, end } = this.bounds();
        if (code === 21) { this.buffer = this.buffer.slice(0, start) + this.buffer.slice(this.cursor); this.cursor = start; }
        else this.buffer = this.buffer.slice(0, this.cursor) + this.buffer.slice(end);
        index += 1;
        continue;
      }
      if (code === 23) {
        const end = this.cursor;
        this.wordLeft();
        this.buffer = this.buffer.slice(0, this.cursor) + this.buffer.slice(end);
        index += 1;
        continue;
      }
      if (code < 32) { index += 1; continue; }
      let end = index + 1;
      while (end < data.length) {
        const next = data.charCodeAt(end);
        if (next === 27 || next === 10 || next === 13 || next < 32 || next === 127) break;
        end += 1;
      }
      this.insert(data.slice(index, end));
      index = end;
    }
    return lines;
  }
}
