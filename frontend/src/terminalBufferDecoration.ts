import type { CustomAppearance } from './appearance';
import { colorForRole, load } from './appearance';
import { completionSpans, listingSpans } from './terminalSemantic';
import { genericSyntaxSpans, shellPrompt, type SyntaxSpan } from './terminalSyntax';
import { directoryListingSpans, upgradeSpansWithDirectory, type DirectoryIndexSnapshot } from './terminalDirectoryIndex';
import type { IBuffer, IBufferLine, IDecoration, Terminal } from '@xterm/xterm';

export { listingSpans };
interface LineEntry { text: string; currentPrompt: boolean; decorations: IDecoration[] }

function cellColumn(line: IBufferLine, text: string, index: number): number {
  let column = 0;
  let offset = 0;
  for (const character of text) {
    if (offset >= index) break;
    column += Math.max(1, line.getCell(column)?.getWidth() ?? 1);
    offset += character.length;
  }
  return column;
}

/** Split spans into runs of default-colored cells so server ANSI colors win. */
function defaultColorSegments(line: IBufferLine, text: string, spans: SyntaxSpan[]): SyntaxSpan[] {
  const result: SyntaxSpan[] = [];
  for (const span of spans) {
    let runStart = -1;
    let offset = span.start;
    let column = cellColumn(line, text, span.start);
    for (const character of text.slice(span.start, span.end)) {
      const cell = line.getCell(column);
      const isDefault = cell ? cell.isFgDefault() : true;
      if (isDefault && runStart < 0) runStart = offset;
      if (!isDefault && runStart >= 0) { result.push({ start: runStart, end: offset, role: span.role }); runStart = -1; }
      offset += character.length;
      column += Math.max(1, cell?.getWidth() ?? 1);
    }
    if (runStart >= 0) result.push({ start: runStart, end: offset, role: span.role });
  }
  return result;
}

/** Colors parsed terminal rows without depending on the server's raw ANSI layout. */
export class TerminalBufferDecorator {
  private lines = new Map<number, LineEntry>();
  private active = new Set<IDecoration>();
  private paletteKey = '';
  private semanticEnabled = false;
  private directoryKey = '';
  constructor(private readonly terminal: Terminal, private readonly enabled: () => boolean, private readonly appearance: () => CustomAppearance = load, private readonly directory: () => DirectoryIndexSnapshot | undefined = () => undefined) {}

  update() {
    if (this.terminal.buffer.active === this.terminal.buffer.alternate) {
      this.clear();
      return;
    }
    const appearance = this.appearance();
    const semanticEnabled = this.enabled();
    const paletteKey = Object.values(appearance).join('|');
    const directory = this.directory();
    const directoryKey = directory?.key ?? '';
    if (paletteKey !== this.paletteKey || semanticEnabled !== this.semanticEnabled || directoryKey !== this.directoryKey) {
      this.clear();
      this.paletteKey = paletteKey;
      this.semanticEnabled = semanticEnabled;
      this.directoryKey = directoryKey;
    }
    const buffer = this.terminal.buffer.active;
    const start = Math.max(0, buffer.viewportY);
    const end = Math.min(buffer.length, start + this.terminal.rows);
    for (let row = start; row < end; row += 1) {
      const line = buffer.getLine(row);
      if (line) this.decorateLine(buffer, row, line, appearance, directory);
    }
    while (this.lines.size > 200) {
      const oldest = this.lines.entries().next().value as [number, LineEntry] | undefined;
      if (!oldest) break;
      oldest[1].decorations.forEach((decoration) => { decoration.dispose(); this.active.delete(decoration); });
      this.lines.delete(oldest[0]);
    }
  }

  private decorateLine(buffer: IBuffer, row: number, line: IBufferLine, appearance: CustomAppearance, directory?: DirectoryIndexSnapshot) {
    const text = line.translateToString(true);
    const currentPrompt = row === buffer.baseY + buffer.cursorY && Boolean(shellPrompt(text));
    const previous = this.lines.get(row);
    if (previous?.text === text && previous.currentPrompt === currentPrompt && previous.decorations.every((decoration) => !decoration.marker.isDisposed && decoration.marker.line === row)) return;
    previous?.decorations.forEach((decoration) => { decoration.dispose(); this.active.delete(decoration); });
    const entry: LineEntry = { text, currentPrompt, decorations: [] };
    this.lines.set(row, entry);
    const listings = listingSpans(text);
    const completions = listings.length ? [] : completionSpans(text);
    const directoryRow = listings.length || !this.semanticEnabled ? [] : directoryListingSpans(text, directory);
    const spans = this.semanticEnabled
      ? (listings.length ? listings
        : directoryRow.length ? defaultColorSegments(line, text, directoryRow)
        : completions.length ? defaultColorSegments(line, text, completions)
        : upgradeSpansWithDirectory(text, genericSyntaxSpans(text), directory))
      : [];
    for (const span of spans) {
      const marker = this.terminal.registerMarker(row - buffer.baseY - buffer.cursorY);
      if (marker.line < 0) { marker.dispose(); continue; }
      const x = cellColumn(line, text, span.start);
      const width = cellColumn(line, text, span.end) - x;
      const decoration = this.terminal.registerDecoration({ marker, x, width, foregroundColor: colorForRole(span.role, appearance), layer: 'bottom' });
      if (!decoration) { marker.dispose(); continue; }
      decoration.onDispose(() => { this.active.delete(decoration); marker.dispose(); });
      entry.decorations.push(decoration);
      this.active.add(decoration);
    }
  }

  clear() {
    this.active.forEach((decoration) => decoration.dispose());
    this.active.clear();
    this.lines.clear();
  }

  dispose() { this.clear(); }
}
