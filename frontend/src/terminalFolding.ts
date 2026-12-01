import type { CustomAppearance } from './appearance';
import { colorForRole, load } from './appearance';
import { shellPrompt } from './terminalSyntax';
import type { IDecoration, IMarker, Terminal } from '@xterm/xterm';

/** A logical row group: a prompt line plus the output rows it produced. */
export interface PromptBlock { start: number; end: number; outputRows: number }

const BLANK_TRIM_GUARD = 64;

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
}

const cellHeight = (terminal: Terminal): number => {
  const dimensions = (terminal as unknown as { _core?: { _renderService?: { dimensions?: { css?: { cell?: { height?: number } } } } } })._core?._renderService?.dimensions;
  return dimensions?.css?.cell?.height ?? 0;
};

/**
 * Command folding: every prompt with output gets a −/+ toggle in the left
 * gutter. Collapsing covers only the output rows with a clickable summary
 * strip — prompt lines and the live prompt stay visible, and folding never
 * rewrites the buffer, so PTY echo and cursor math stay exact. Prompts are
 * tracked with markers so scrollback trimming never mixes up blocks.
 */
export class TerminalOutputFolding {
  private entries: PromptEntry[] = [];
  private collapsed = new Set<number>();
  private scanAnchor?: IMarker;
  private paletteKey = '';
  private wasAlternate = false;
  private wasEnabled = true;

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

  toggle(id: number) {
    if (this.collapsed.has(id)) this.collapsed.delete(id);
    else this.collapsed.add(id);
    const entry = this.entries.find((item) => item.marker.id === id);
    const element = entry?.toggle?.element;
    if (element) {
      element.textContent = this.collapsed.has(id) ? '+' : '−';
      element.title = this.collapsed.has(id) ? '展开该命令输出' : '折叠该命令输出';
    }
    this.update();
  }

  update() {
    const buffer = this.terminal.buffer.active;
    const alternate = buffer === this.terminal.buffer.alternate;
    if (alternate) { this.wasAlternate = true; return; }
    const enabled = this.enabled();
    const appearance = this.appearance();
    const paletteKey = Object.values(appearance).join('|');
    if (!enabled || paletteKey !== this.paletteKey || this.wasAlternate) {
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
    const from = anchorLine === undefined ? 0 : Math.min(anchorLine, cursorRow);
    if (anchorLine === undefined) this.resetEntries();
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
        this.disposeDecorations(entry);
        const index = this.entries.indexOf(entry);
        if (index >= 0) this.entries.splice(index, 1);
      });
      this.entries.push(entry);
      added += 1;
    }
    if (added) this.entries.sort((a, b) => a.marker.line - b.marker.line);
    this.scanAnchor?.dispose();
    this.scanAnchor = buffer.length ? this.terminal.registerMarker(buffer.length - 1 - cursorRow) : undefined;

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
      element.onclick = (event) => { event.stopPropagation(); this.toggle(id); };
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
    const rows = Math.max(0, block.end - block.start - 1);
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
      element.onclick = (event) => { event.stopPropagation(); this.toggle(id); };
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
  }

  dispose() { this.clear(); }
}
