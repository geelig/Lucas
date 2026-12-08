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
  // C preprocessor words (the leading # is handled separately).
  'include', 'define', 'undef', 'ifdef', 'ifndef', 'endif', 'pragma',
]);

// Literal values get their own constant color, separate from control keywords.
const constants = new Set([
  'true', 'false', 'TRUE', 'FALSE', 'True', 'False', 'None', 'nil', 'null', 'NULL', 'nullptr',
  'undefined', 'NaN', 'Infinity', 'yes', 'no', 'on', 'off',
]);

// Common builtin types across Go/Java/C/Rust/Python: a distinct type color.
const typeNames = new Set([
  'string', 'bool', 'int8', 'int16', 'int32', 'int64', 'uint', 'uint8', 'uint16', 'uint32', 'uint64',
  'byte', 'rune', 'float32', 'float64', 'complex64', 'complex128', 'error', 'any',
  'String', 'Integer', 'Long', 'Double', 'Float', 'Boolean', 'Character', 'Object', 'List', 'Map', 'Set',
  'ArrayList', 'HashMap', 'HashSet', 'Optional', 'StringBuilder', 'Exception', 'Thread',
  'size_t', 'ssize_t', 'ptrdiff_t', 'wchar_t', 'int8_t', 'int16_t', 'int32_t', 'int64_t',
  'uint8_t', 'uint16_t', 'uint32_t', 'uint64_t', 'intptr_t', 'uintptr_t', 'FILE',
  'i8', 'i16', 'i32', 'i64', 'i128', 'u8', 'u16', 'u32', 'u64', 'u128', 'f32', 'f64', 'usize', 'isize',
  'str', 'Str', 'Vec', 'Box', 'Arc', 'Rc', 'Option', 'Result', 'Some', 'Ok', 'Err',
  'dict', 'list', 'tuple', 'set', 'frozenset', 'bytes', 'bytearray', 'object',
  'DataFrame', 'Series', 'ndarray',
]);

const identifierStart = /[A-Za-z_$]/;
const identifierPart = /[A-Za-z0-9_$]/;
const preprocessor = /^#\s*(?:include|define|undef|if|ifdef|ifndef|elif|else|endif|pragma|error|warning)\b/;
const operatorPattern = /^(?:=>|->|::|\+\+|--|&&|\|\||==|!=|<=|>=|<<|>>|\+=|-=|\*=|\/=|%=|&=|\|=|\^=|\?\?|[+\-*/%=<>!&|^~?:])/;
const variablePattern = /^\$\{?[A-Za-z_][A-Za-z0-9_]*\}?|^\$[0-9@*#?$!]/;
const tagPattern = /^<\/?[A-Za-z][\w.:-]*|^\/?>/;
const decoratorPattern = /^@[A-Za-z_][\w.]*/;

/** A code-only lexer for Vim rows; shell prompts and command output use terminalSyntax instead. */
export function vimSyntaxSpans(text: string): SyntaxSpan[] {
  const spans: SyntaxSpan[] = [];
  let index = 0;
  while (index < text.length) {
    const rest = text.slice(index);
    if (preprocessor.test(rest)) {
      const directive = /^#\s*[A-Za-z_]+/.exec(rest)?.[0] ?? '#';
      spans.push({ start: index, end: index + directive.length, role: 'preprocessor' });
      index += directive.length;
      continue;
    }
    if (rest.startsWith('//') || (text[index] === '#' && !preprocessor.test(rest))) {
      spans.push({ start: index, end: text.length, role: 'comment' });
      break;
    }
    if (rest.startsWith('/*')) {
      const close = text.indexOf('*/', index + 2);
      const end = close < 0 ? text.length : close + 2;
      spans.push({ start: index, end, role: 'comment' });
      index = end;
      continue;
    }
    if (text[index] === '@' && decoratorPattern.test(rest)) {
      const decorator = decoratorPattern.exec(rest)?.[0] ?? '@';
      spans.push({ start: index, end: index + decorator.length, role: 'preprocessor' });
      index += decorator.length;
      continue;
    }
    if (text[index] === '$') {
      const variable = variablePattern.exec(rest)?.[0];
      if (variable) {
        spans.push({ start: index, end: index + variable.length, role: 'variable' });
        index += variable.length;
        continue;
      }
    }
    if (text[index] === '<' && tagPattern.test(rest)) {
      const tag = tagPattern.exec(rest)?.[0] ?? '<';
      spans.push({ start: index, end: index + tag.length, role: 'tag' });
      index += tag.length;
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
      const next = text.slice(end).match(/^\s*/)?.[0].length ?? 0;
      if (constants.has(word)) spans.push({ start: index, end, role: 'constant' });
      else if (keywords.has(word)) {
        // Language types share the keyword list but deserve their own color.
        const role = ['boolean', 'byte', 'char', 'double', 'float', 'int', 'long', 'short', 'signed', 'unsigned', 'void', 'str'].includes(word) ? 'typeName' : 'keyword';
        spans.push({ start: index, end, role });
      }
      else if (typeNames.has(word)) spans.push({ start: index, end, role: 'typeName' });
      else if (text[end + next] === '(') spans.push({ start: index, end, role: 'function' });
      else if (/^[A-Z][A-Z0-9_]+$/.test(word) && word.length > 1) spans.push({ start: index, end, role: 'constant' });
      else if (/^[A-Z]/.test(word)) spans.push({ start: index, end, role: 'typeName' });
      else if (text[index - 1] === '.') spans.push({ start: index, end, role: 'property' });
      index = end;
      continue;
    }
    const operator = operatorPattern.exec(rest)?.[0];
    if (operator) {
      spans.push({ start: index, end: index + operator.length, role: 'operator' });
      index += operator.length;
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
    const gutterMatch = /^(\s{0,7})(\d+)(\s+)/.exec(text);
    const gutter = gutterMatch?.[0].length ?? 0;
    const offsets = columnOffsets(text, cells);
    if (gutterMatch) {
      // Relative line numbers get their own subdued color before the code spans.
      const numberStart = gutterMatch[1].length;
      this.paint(buffer, row, entry, offsets[numberStart], offsets[numberStart + gutterMatch[2].length] - offsets[numberStart], 'lineNumber', appearance);
    }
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
