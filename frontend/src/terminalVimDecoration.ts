import type { SyntaxSpan } from './terminalSyntax';
import { colorForRole, load } from './appearance';
import type { CustomAppearance } from './appearance';
import type { IBuffer, IBufferCell, IBufferLine, IDecoration, Terminal } from '@xterm/xterm';

const keywords = new Set([
  // Shell and Python.
  'and', 'as', 'assert', 'async', 'await', 'case', 'class', 'def', 'del', 'elif',
  'except', 'fi', 'finally', 'from', 'global', 'import', 'is', 'lambda', 'local',
  'match', 'nonlocal', 'not', 'or', 'pass', 'raise', 'self', 'then', 'try', 'with', 'yield',
  // Go.
  'chan', 'defer', 'fallthrough', 'func', 'go', 'goto', 'interface', 'map', 'package',
  'range', 'select', 'struct', 'type', 'var',
  // JavaScript, Java and C-family languages.
  'abstract', 'auto', 'boolean', 'byte', 'catch', 'char', 'const', 'constexpr', 'default',
  'do', 'double', 'else', 'enum', 'export', 'extends', 'extern', 'final', 'float', 'for',
  'function', 'get', 'if', 'implements', 'in', 'inline', 'instanceof', 'int', 'let', 'long',
  'native', 'new', 'of', 'operator', 'private', 'protected', 'public', 'record', 'register',
  'restrict', 'return', 'sealed', 'set', 'short', 'signed', 'sizeof', 'static', 'strictfp',
  'super', 'switch', 'synchronized', 'template', 'this', 'throw', 'throws', 'transient',
  'typedef', 'typeof', 'union', 'unsigned', 'using', 'virtual', 'void', 'volatile', 'while',
  '_Bool', '_Complex', '_Imaginary',
  // Common literal values.
  'true', 'false', 'TRUE', 'FALSE', 'True', 'False', 'None', 'nil', 'null', 'NULL', 'nullptr',
  // C preprocessor words (the leading # is handled separately).
  'include', 'define', 'undef', 'ifdef', 'ifndef', 'endif', 'pragma',
]);

const identifierStart = /[A-Za-z_$]/;
const identifierPart = /[A-Za-z0-9_$]/;
const preprocessor = /^#\s*(?:include|define|undef|if|ifdef|ifndef|elif|else|endif|pragma|error|warning)\b/;

/** A code-only lexer for Vim rows; shell prompts and command output use terminalSyntax instead. */
export function vimSyntaxSpans(text: string): SyntaxSpan[] {
  const spans: SyntaxSpan[] = [];
  let index = 0;
  while (index < text.length) {
    const rest = text.slice(index);
    if (rest.startsWith('//') || (text[index] === '#' && !preprocessor.test(rest))) {
      spans.push({ start: index, end: text.length, role: 'muted' });
      break;
    }
    if (rest.startsWith('/*')) {
      const close = text.indexOf('*/', index + 2);
      const end = close < 0 ? text.length : close + 2;
      spans.push({ start: index, end, role: 'muted' });
      index = end;
      continue;
    }
    const quote = text[index];
    if (quote === '"' || quote === "'" || quote === '`') {
      let end = index + 1;
      while (end < text.length) {
        if (text[end] === '\\') { end += 2; continue; }
        if (text[end] === quote) { end += 1; break; }
        end += 1;
      }
      spans.push({ start: index, end: Math.min(end, text.length), role: 'string' });
      index = end;
      continue;
    }
    if (/\d/.test(text[index]) || (text[index] === '.' && /\d/.test(text[index + 1] ?? ''))) {
      const number = /^(?:0[xX][0-9a-fA-F]+|0[bB][01]+|(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)/.exec(rest);
      if (number) {
        spans.push({ start: index, end: index + number[0].length, role: 'number' });
        index += number[0].length;
        continue;
      }
    }
    if (identifierStart.test(text[index])) {
      let end = index + 1;
      while (end < text.length && identifierPart.test(text[end])) end += 1;
      const word = text.slice(index, end);
      if (keywords.has(word)) spans.push({ start: index, end, role: 'keyword' });
      index = end;
      continue;
    }
    index += 1;
  }
  return spans;
}

interface VimLineEntry {
  text: string;
  nativeColors: string;
  decorations: IDecoration[];
}

function vimEvidence(text: string): boolean {
  const value = text.trim();
  // Vim translates its own messages: zh_CN servers show "-- 插入 --",
  // "\"文件\" 4行, 80字节" and "1,1 全部"; Vim 8+ counts characters (C) not bytes (B).
  return /^--\s+(?:INSERT|VISUAL|REPLACE|SELECT|COMMAND|V-LINE|V-BLOCK|插入|可视|视觉|替换|选择|命令).*--$/.test(value)
    || fileSummary(value)
    || newFileMessage(value)
    || rulerPosition(value);
}

const fileSummary = (value: string) => /^".*"\s+(?:\d+L,\s*\d+[BC]\b|\d+行[,，]\s*\d+(?:字节|字符))/.test(value);
const newFileMessage = (value: string) => /^\[(?:New File|New|No Name|新文件|新|未命名)\]/.test(value);
const rulerPosition = (value: string) => /\b\d+,\d+\s+(?:All|Top|Bot|全部|顶端|底端|\d+%)$/.test(value);

function vimStatusLine(text: string): boolean {
  const value = text.trim();
  return !value || /^[~@]$/.test(value)
    || /^--\s+.*--$/.test(value)
    || /^[:/?]/.test(value)
    || /^(?:Press ENTER or type command to continue|按\s*ENTER|请按 ENTER)/i.test(value)
    || fileSummary(value)
    || newFileMessage(value)
    || rulerPosition(value);
}

function vimTildeEvidence(line: IBufferLine, text: string): boolean {
  if (!/^[~@]$/.test(text.trim())) return false;
  const column = text.search(/\S/);
  return column >= 0 && line.getCell(column)?.isFgDefault() === false;
}

function columnOffsets(text: string, cells: (IBufferCell | undefined)[]): number[] {
  const offsets = new Array<number>(text.length + 1);
  let offset = 0;
  let column = 0;
  for (const character of text) {
    for (let index = 0; index < character.length; index += 1) offsets[offset + index] = column;
    offset += character.length;
    column += Math.max(1, cells[column]?.getWidth() ?? 1);
    offsets[offset] = column;
  }
  return offsets;
}

/** Client-only Vim syntax colors. It never writes to the terminal or alters buffer contents. */
export class TerminalVimDecoration {
  private lines = new Map<number, VimLineEntry>();
  private active = new Set<IDecoration>();
  private paletteKey = '';
  private vimSession = false;

  constructor(
    private readonly terminal: Terminal,
    private readonly enabled: () => boolean,
    private readonly appearance: () => CustomAppearance = load,
  ) {}

  update() {
    const buffer = this.terminal.buffer.active;
    if (!this.enabled() || buffer.type !== 'alternate') {
      this.vimSession = false;
      this.clear();
      return;
    }
    const start = Math.max(0, buffer.viewportY);
    const end = Math.min(buffer.length, start + this.terminal.rows);
    if (!this.vimSession) {
      for (let row = start; row < end; row += 1) {
        const line = buffer.getLine(row);
        const text = line?.translateToString(true) ?? '';
        if (vimEvidence(text) || (line && vimTildeEvidence(line, text))) { this.vimSession = true; break; }
      }
    }
    if (!this.vimSession) { this.clear(); return; }
    const appearance = this.appearance();
    const paletteKey = Object.values(appearance).join('|');
    if (paletteKey !== this.paletteKey) {
      this.clear();
      this.paletteKey = paletteKey;
    }
    for (let row = start; row < end; row += 1) {
      const line = buffer.getLine(row);
      if (!line) continue;
      const text = line.translateToString(true);
      if (row >= buffer.baseY + this.terminal.rows - 2 || vimStatusLine(text)) {
        this.remove(row);
        continue;
      }
      this.decorateLine(buffer, row, line, text, appearance);
    }
    while (this.lines.size > 200) {
      const oldest = this.lines.keys().next().value as number | undefined;
      if (oldest === undefined) break;
      this.remove(oldest);
    }
  }

  private decorateLine(buffer: IBuffer, row: number, line: IBufferLine, text: string, appearance: CustomAppearance) {
    const cells = Array.from({ length: this.terminal.cols }, (_, column) => line.getCell(column));
    const nativeColors = cells.map((cell) => cell && !cell.isFgDefault() ? '1' : '0').join('');
    const previous = this.lines.get(row);
    if (previous?.text === text && previous.nativeColors === nativeColors
      && previous.decorations.every((decoration) => !decoration.marker.isDisposed && decoration.marker.line === row)) return;
    this.remove(row);
    const entry: VimLineEntry = { text, nativeColors, decorations: [] };
    this.lines.set(row, entry);
    const gutter = /^\s{0,7}\d+\s+/.exec(text)?.[0].length ?? 0;
    const offsets = columnOffsets(text, cells);
    for (const span of vimSyntaxSpans(text.slice(gutter))) {
      const start = offsets[span.start + gutter];
      const end = offsets[span.end + gutter];
      let runStart = -1;
      for (let column = start; column <= end; column += 1) {
        const paintable = column < end && cells[column]?.isFgDefault() === true;
        if (paintable && runStart < 0) runStart = column;
        if ((!paintable || column === end) && runStart >= 0) {
          this.paint(buffer, row, entry, runStart, column - runStart, span.role, appearance);
          runStart = -1;
        }
      }
    }
  }

  private paint(buffer: IBuffer, row: number, entry: VimLineEntry, x: number, width: number, role: SyntaxSpan['role'], appearance: CustomAppearance) {
    if (width <= 0) return;
    const marker = this.terminal.registerMarker(row - buffer.baseY - buffer.cursorY);
    if (marker.line < 0) { marker.dispose(); return; }
    const decoration = this.terminal.registerDecoration({
      marker, x, width, foregroundColor: colorForRole(role, appearance), layer: 'bottom',
    });
    if (!decoration) { marker.dispose(); return; }
    decoration.onDispose(() => { this.active.delete(decoration); marker.dispose(); });
    entry.decorations.push(decoration);
    this.active.add(decoration);
  }

  private remove(row: number) {
    const entry = this.lines.get(row);
    if (!entry) return;
    entry.decorations.forEach((decoration) => decoration.dispose());
    this.lines.delete(row);
  }

  clear() {
    this.active.forEach((decoration) => decoration.dispose());
    this.active.clear();
    this.lines.clear();
  }

  dispose() { this.clear(); }
}
