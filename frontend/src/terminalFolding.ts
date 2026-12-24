import type { CustomAppearance } from './appearance';
import { colorForRole, load } from './appearance';
import { TerminalTimestampGutter } from './terminalGutter';
import { shellPrompt } from './terminalSyntax';
import type { IBufferLine, IDecoration, IMarker, Terminal } from '@xterm/xterm';

/** A logical row group: a prompt line plus the output rows it produced. */
export interface PromptBlock { start: number; end: number; outputRows: number }

const BLANK_TRIM_GUARD = 64;
/** Bounded rescan window when the scan anchor was trimmed out of scrollback. */
const ANCHOR_LOSS_RESCAN = 2048;

/** Build blocks from ordered prompt rows; trailing blank rows are trimmed (bounded). */
export function blocksFromPrompts(promptRows: number[], rowCount: number, isBlank: (row: number) => boolean): PromptBlock[] {
  const blocks: PromptBlock[] = [];
  for (let index = 0; index < promptRows.length; index += 1) {
    const start = promptRows[index];
    let end = promptRows[index + 1] ?? rowCount;
    let trimmed = 0;
    while (end > start + 1 && trimmed < BLANK_TRIM_GUARD && isBlank(end - 1)) { end -= 1; trimmed += 1; }
    blocks.push({ start, end, outputRows: Math.max(0, end - start - 1) });
  }
  return blocks;
}

/** Split buffer rows into command blocks. Wrapped continuation rows never start a block. */
export function scanPromptBlocks(rows: (string | undefined)[], wrapped: boolean[] = []): PromptBlock[] {
  const prompts: number[] = [];
  rows.forEach((text, index) => {
    if (text !== undefined && !wrapped[index] && shellPrompt(text)) prompts.push(index);
  });
  return blocksFromPrompts(prompts, rows.length, (row) => !(rows[row] ?? '').trim());
}

interface PromptEntry {
  marker: IMarker;
  text: string;
  toggle?: IDecoration;
  fold?: IDecoration;
  foldMarker?: IMarker;
  foldAnchorRow?: number;
  foldEnd?: number;
  foldedLines?: IBufferLine[];
  foldedFillCount?: number;
  foldedRowCount?: number;
  restoreTimestamps?: (start: number) => void;
}

const cellHeight = (terminal: Terminal): number => {
  const dimensions = (terminal as unknown as { _core?: { _renderService?: { dimensions?: { css?: { cell?: { height?: number } } } } } })._core?._renderService?.dimensions;
  return dimensions?.css?.cell?.height ?? 0;
};

type MutableFoldBuffer = {
  lines: { readonly length: number; get: (row: number) => IBufferLine; splice: (start: number, deleteCount: number, ...items: IBufferLine[]) => void; push: (line: IBufferLine) => void; pop: () => void };
  ybase: number; ydisp: number; y: number; savedY: number;
  getBlankLine: (attr: unknown) => IBufferLine;
  getNullCell: () => unknown;
};

function mutableFoldBuffer(terminal: Terminal): MutableFoldBuffer | undefined {
  return (terminal as unknown as { _core?: { _bufferService?: { buffer?: MutableFoldBuffer } } })._core?._bufferService?.buffer;
}

function redrawFoldRows(terminal: Terminal) {
  if (!terminal.element) return;
  // Folding splices real buffer rows, so the viewport must rebuild its scroll
  // area height and scrollTop immediately; otherwise wheel scrolling stays
  // stuck on stale bounds and history cannot be reached.
  (terminal as unknown as { _core?: { viewport?: { syncScrollArea?: (immediate?: boolean) => void } } })._core?.viewport?.syncScrollArea?.(true);
  terminal.refresh(0, terminal.rows - 1);
}

/** Remove completed output as real buffer rows, keeping all terminal coordinates consistent. */
function removeFoldRows(terminal: Terminal, start: number, end: number): { lines: IBufferLine[]; fill: number } | undefined {
  const buffer = mutableFoldBuffer(terminal);
  if (!buffer || end <= start) return buffer ? { lines: [], fill: 0 } : undefined;
  const amount = end - start;
  const lines = Array.from({ length: amount }, (_, index) => buffer.lines.get(start + index)).filter((line): line is IBufferLine => Boolean(line));
  if (lines.length !== amount) return undefined;
  const cursor = buffer.ybase + buffer.y;
  const oldYbase = buffer.ybase;
  const shift = (position: number) => position <= start ? position : Math.max(start, position - amount);
  buffer.lines.splice(start, amount);
  buffer.ybase = shift(oldYbase);
  buffer.ydisp = shift(buffer.ydisp);
  buffer.savedY = shift(buffer.savedY);
  buffer.y = Math.max(0, Math.min(terminal.rows - 1, shift(cursor) - buffer.ybase));
  let fill = 0;
  while (buffer.lines.length < buffer.ybase + terminal.rows) {
    buffer.lines.push(buffer.getBlankLine(buffer.getNullCell()));
    fill += 1;
  }
  terminal.clearSelection();
  redrawFoldRows(terminal);
  return { lines, fill };
}

function restoreFoldRows(terminal: Terminal, start: number, lines: IBufferLine[], fill: number): number | undefined {
  const buffer = mutableFoldBuffer(terminal);
  if (!buffer) return;
  if (!lines.length) return start;
  const amount = lines.length;
  const cursor = buffer.ybase + buffer.y;
  const oldYbase = buffer.ybase;
  const shift = (position: number) => position >= start ? position + amount : position;
  const expandedLength = buffer.lines.length + amount;
  buffer.lines.splice(start, 0, ...lines);
  const trimmed = expandedLength - buffer.lines.length;
  buffer.ybase = shift(oldYbase);
  buffer.ydisp = shift(buffer.ydisp);
  buffer.savedY = shift(buffer.savedY);
  buffer.y = Math.max(0, Math.min(terminal.rows - 1, shift(cursor) - buffer.ybase));
  let remainingFill = fill;
  while (remainingFill > 0 && buffer.lines.length > 0) {
    const last = terminal.buffer.active.getLine(buffer.lines.length - 1);
    if (last?.translateToString(true).trim()) break;
    buffer.lines.pop();
    remainingFill -= 1;
  }
  terminal.clearSelection();
  redrawFoldRows(terminal);
  return start - trimmed;
}

/**
 * Command folding: every prompt with output gets a −/+ toggle in the left
 * gutter. Collapsing covers only the output rows with a clickable summary
 * strip. Completed output rows are removed as a reversible display compaction;
 * the cursor, selection and markers stay in the same coordinate system.
 * Resize restores rows before reflow, and PTY input is never rewritten.
 */
export class TerminalOutputFolding {
  private entries: PromptEntry[] = [];
  private collapsed = new Set<number>();
  private scanAnchor?: IMarker;
  private paletteKey = '';
  private wasAlternate = false;
  private wasEnabled = true;
  private disposed = false;
  private hasScanned = false;

  constructor(
    private readonly terminal: Terminal,
    private readonly enabled: () => boolean,
    private readonly appearance: () => CustomAppearance = load,
  ) {}

  get collapsedCount(): number { return this.collapsed.size; }

  /** Whether folding decorations are currently active (enabled and normal buffer). */
  get active(): boolean { return this.wasEnabled && !this.wasAlternate; }

  /** Marker id of the prompt at a buffer row, for tests and external toggling. */
  promptAt(row: number): number | undefined {
    return this.entries.find((entry) => !entry.marker.isDisposed && entry.marker.line === row)?.marker.id;
  }

  async toggle(id: number) {
    // Drain xterm's asynchronous parser before changing row positions.
    await new Promise<void>((resolve) => this.terminal.write('', resolve));
    if (this.disposed) return;
    const entry = this.entries.find((item) => item.marker.id === id);
    if (!entry || entry.marker.isDisposed) return;
    const collapsing = !this.collapsed.has(id);
    if (collapsing) this.collapsed.add(id); else this.collapsed.delete(id);
    if (collapsing) this.compactEntry(entry); else this.restoreEntry(entry);
    const element = entry?.toggle?.element;
    if (element) {
      element.textContent = this.collapsed.has(id) ? '+' : '−';
      element.title = this.collapsed.has(id) ? '展开该命令输出' : '折叠该命令输出';
    }
    this.update();
    if (this.terminal.element) requestAnimationFrame(() => { if (!this.disposed) redrawFoldRows(this.terminal); });
  }

  /** Restore hidden rows before reflow; columns and wrapped rows may change. */
  prepareResize() {
    for (const entry of this.entries) this.restoreEntry(entry);
    this.collapsed.clear();
  }

  private compactEntry(entry: PromptEntry) {
    if (entry.foldedLines) return;
    const buffer = this.terminal.buffer.active;
    const index = this.entries.indexOf(entry);
    const next = this.entries[index + 1];
    const start = entry.marker.line;
    const isBlank = (row: number) => !(buffer.getLine(row)?.translateToString(true) ?? '').trim();
    const block = blocksFromPrompts(next && !next.marker.isDisposed ? [start, next.marker.line] : [start], buffer.length, isBlank)[0];
    if (!block || block.outputRows <= 0) return;
    const cursorRow = buffer.baseY + buffer.cursorY;
    const foldEnd = cursorRow > block.start && cursorRow < block.end ? cursorRow : block.end;
    entry.foldedRowCount = Math.max(0, foldEnd - block.start - 1);
    const foldStart = block.start + 2;
    const restoreTimestamps = TerminalTimestampGutter.captureFoldedRows(this.terminal, foldStart, foldEnd);
    const removal = removeFoldRows(this.terminal, foldStart, foldEnd);
    if (removal) {
      entry.foldedLines = removal.lines;
      entry.foldedFillCount = removal.fill;
      entry.restoreTimestamps = restoreTimestamps;
    }
  }

  private restoreEntry(entry: PromptEntry) {
    if (!entry.foldedLines || entry.marker.isDisposed) return;
    const restoreTimestamps = entry.restoreTimestamps;
    const restoredStart = restoreFoldRows(this.terminal, entry.marker.line + 2, entry.foldedLines, entry.foldedFillCount ?? 0);
    if (restoredStart !== undefined) {
      restoreTimestamps?.(restoredStart);
      entry.restoreTimestamps = undefined;
      entry.foldedLines = undefined;
      entry.foldedFillCount = undefined;
      entry.foldedRowCount = undefined;
      this.disposeFold(entry);
    }
  }

  update() {
    const buffer = this.terminal.buffer.active;
    const alternate = buffer === this.terminal.buffer.alternate;
    if (alternate) { this.wasAlternate = true; return; }
    const enabled = this.enabled();
    const appearance = this.appearance();
    const paletteKey = Object.values(appearance).join('|');
    if (!enabled || paletteKey !== this.paletteKey || this.wasAlternate) {
      if (!enabled) this.prepareResize();
      this.wasAlternate = false;
      this.paletteKey = paletteKey;
      for (const entry of this.entries) this.disposeDecorations(entry);
      if (!enabled) { this.wasEnabled = false; return; }
    }
    this.wasEnabled = true;

    const cursorRow = buffer.baseY + buffer.cursorY;
    // Rows erased in place (clear / ED2) must drop their stale prompts before
    // rescanning, otherwise rewritten rows would be skipped as "known".
    const validateFrom = Math.min(buffer.viewportY, buffer.baseY);
    const validateTo = Math.min(buffer.length, Math.max(buffer.viewportY + this.terminal.rows, cursorRow + 1));
    for (const entry of [...this.entries]) {
      const row = entry.marker.line;
      if (row < validateFrom || row >= validateTo) continue;
      const text = buffer.getLine(row)?.translateToString(true) ?? '';
      // A rewritten row (clear + new command, live typing) is a new block.
      if (!shellPrompt(text) || text !== entry.text) entry.marker.dispose();
    }
    const anchorLine = this.scanAnchor && !this.scanAnchor.isDisposed && this.scanAnchor.line >= 0 ? this.scanAnchor.line : undefined;
    // Losing the anchor during scrollback trimming must not trigger a full
    // O(scrollback) rescan every frame: surviving entries stay valid (trimmed
    // markers dispose themselves) and new rows only appear near the cursor.
    const from = anchorLine !== undefined
      ? Math.min(anchorLine, cursorRow)
      : this.hasScanned ? Math.max(0, Math.min(cursorRow, buffer.length - 1) - ANCHOR_LOSS_RESCAN) : 0;
    const known = new Set<number>();
    for (let index = this.entries.length - 1; index >= 0; index -= 1) {
      const line = this.entries[index].marker.line;
      if (line < from) break;
      known.add(line);
    }
    let added = 0;
    for (let row = from; row < buffer.length; row += 1) {
      if (known.has(row)) continue;
      const line = buffer.getLine(row);
      if (!line || line.isWrapped) continue;
      if (!shellPrompt(line.translateToString(true))) continue;
      const marker = this.terminal.registerMarker(row - cursorRow);
      if (!marker || marker.line < 0) { marker?.dispose(); continue; }
      const entry: PromptEntry = { marker, text: line.translateToString(true) };
      marker.onDispose(() => {
        this.collapsed.delete(marker.id);
        entry.restoreTimestamps = undefined;
        entry.foldedLines = undefined;
        entry.foldedFillCount = undefined;
        entry.foldedRowCount = undefined;
        this.disposeDecorations(entry);
        const index = this.entries.indexOf(entry);
        if (index >= 0) this.entries.splice(index, 1);
      });
      this.entries.push(entry);
      added += 1;
    }
    if (added) this.entries.sort((a, b) => a.marker.line - b.marker.line);
    this.scanAnchor?.dispose();
    this.scanAnchor = buffer.length ? this.terminal.registerMarker(0) : undefined;
    this.hasScanned = true;

    const viewportStart = buffer.viewportY;
    const viewportEnd = Math.min(buffer.length, viewportStart + this.terminal.rows);
    const isBlank = (row: number) => !(buffer.getLine(row)?.translateToString(true) ?? '').trim();
    for (let index = 0; index < this.entries.length; index += 1) {
      const entry = this.entries[index];
      const start = entry.marker.line;
      if (start < 0) continue;
      if (start >= viewportEnd + 100) break;
      const next = this.entries[index + 1];
      if (next && !next.marker.isDisposed && next.marker.line < viewportStart - 100) { this.disposeDecorations(entry); continue; }
      const block = blocksFromPrompts(next && !next.marker.isDisposed ? [start, next.marker.line] : [start], buffer.length, isBlank)[0];
      const visible = block.start < viewportEnd && block.end > viewportStart;
      if (!visible || block.outputRows <= 0) {
        if (block.end < viewportStart - 100 || block.start > viewportEnd + 100 || block.outputRows <= 0) this.disposeDecorations(entry);
        continue;
      }
      this.ensureToggle(entry, appearance);
      if (this.collapsed.has(entry.marker.id)) {
        // Never cover the live cursor row while a command is still running.
        const foldEnd = cursorRow > block.start && cursorRow < block.end ? cursorRow : block.end;
        const anchorRow = Math.min(Math.max(block.start + 1, viewportStart), foldEnd - 1);
        if (foldEnd > block.start + 1 && anchorRow >= viewportStart && anchorRow < viewportEnd) this.ensureFold(entry, { ...block, end: foldEnd }, anchorRow, appearance);
        else this.disposeFold(entry);
      } else this.disposeFold(entry);
    }
  }

  private ensureToggle(entry: PromptEntry, appearance: CustomAppearance) {
    if (entry.toggle && !entry.toggle.marker.isDisposed) return;
    const id = entry.marker.id;
    const decoration = this.terminal.registerDecoration({ marker: entry.marker, x: 0, width: 1, foregroundColor: colorForRole('muted', appearance), layer: 'top' });
    if (!decoration) return;
    entry.toggle = decoration;
    decoration.onRender((element) => {
      const collapsed = this.collapsed.has(id);
      element.textContent = collapsed ? '+' : '−';
      element.style.transform = 'translateX(-13px)';
      element.style.fontSize = '11px';
      element.style.cursor = 'pointer';
      element.style.textAlign = 'center';
      element.style.userSelect = 'none';
      element.style.opacity = '.75';
      element.title = collapsed ? '展开该命令输出' : '折叠该命令输出';
      element.onclick = (event) => { event.stopPropagation(); void this.toggle(id); };
    });
  }

  private ensureFold(entry: PromptEntry, block: PromptBlock, anchorRow: number, appearance: CustomAppearance) {
    if (entry.fold && entry.foldAnchorRow === anchorRow && entry.foldEnd === block.end && !entry.fold.marker.isDisposed) return;
    this.disposeFold(entry);
    const buffer = this.terminal.buffer.active;
    const marker = this.terminal.registerMarker(anchorRow - buffer.baseY - buffer.cursorY);
    if (!marker || marker.line < 0) { marker?.dispose(); return; }
    const height = block.end - anchorRow;
    const decoration = this.terminal.registerDecoration({ marker, x: 0, width: this.terminal.cols, height, layer: 'top' });
    if (!decoration) { marker.dispose(); return; }
    entry.fold = decoration;
    entry.foldMarker = marker;
    entry.foldAnchorRow = anchorRow;
    entry.foldEnd = block.end;
    const rows = entry.foldedRowCount ?? Math.max(0, block.end - block.start - 1);
    const id = entry.marker.id;
    const endRow = block.end;
    const anchor = anchorRow;
    decoration.onDispose(() => { marker.dispose(); if (entry.fold === decoration) { entry.fold = undefined; entry.foldMarker = undefined; entry.foldAnchorRow = undefined; entry.foldEnd = undefined; } });
    const background = appearance.background;
    const foreground = colorForRole('muted', appearance);
    decoration.onRender((element) => {
      const css = cellHeight(this.terminal);
      if (css) element.style.height = (endRow - anchor) * css + 'px';
      element.style.background = background;
      element.style.color = foreground;
      element.style.fontSize = '11px';
      element.style.paddingLeft = '8px';
      element.style.cursor = 'pointer';
      element.style.userSelect = 'none';
      element.style.overflow = 'hidden';
      element.style.whiteSpace = 'nowrap';
      element.style.borderTop = '1px solid ' + foreground + '40';
      element.style.boxSizing = 'border-box';
      element.textContent = '⋯ 已折叠 ' + rows + ' 行输出 · 点击展开';
      element.title = '点击展开该命令输出';
      element.onclick = (event) => { event.stopPropagation(); void this.toggle(id); };
    });
  }

  private disposeFold(entry: PromptEntry) {
    entry.fold?.dispose();
    entry.fold = undefined;
    entry.foldMarker = undefined;
    entry.foldAnchorRow = undefined;
    entry.foldEnd = undefined;
  }

  private disposeDecorations(entry: PromptEntry) {
    entry.toggle?.dispose();
    entry.toggle = undefined;
    this.disposeFold(entry);
  }

  private resetEntries() {
    for (const entry of [...this.entries]) entry.marker.dispose();
    this.entries = [];
    this.collapsed.clear();
  }

  clear() {
    this.scanAnchor?.dispose();
    this.scanAnchor = undefined;
    this.resetEntries();
    this.hasScanned = false;
  }

  dispose() { this.disposed = true; this.clear(); }
}
