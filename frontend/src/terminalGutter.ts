import type { CustomAppearance } from './appearance';
import { colorForRole, load } from './appearance';
import type { IDecoration, IMarker, Terminal } from '@xterm/xterm';

/** '[HH:MM:SS]' plus one separating space, drawn in the terminal's left padding. */
export const GUTTER_COLUMNS = 11;
const MAX_ENTRIES = 2000;
const VIEWPORT_MARGIN = 4;

type CellMetrics = { _core?: { _renderService?: { dimensions?: { css?: { cell?: { width?: number; height?: number } } } } } };

export function terminalCellSize(term: Terminal): { width: number; height: number } {
  const cell = (term as unknown as CellMetrics)._core?._renderService?.dimensions?.css?.cell;
  return { width: cell?.width ?? 0, height: cell?.height ?? 0 };
}

/** Left padding reserved for the gutter; 0 while cell metrics are unknown. */
export function timestampGutterPixels(term: Terminal): number {
  const { width } = terminalCellSize(term);
  return width > 0 ? Math.ceil(GUTTER_COLUMNS * width) : 0;
}

/**
 * The gutter exists only on the normal screen. Full-screen apps (vim/top/
 * less) own every cell: keeping the left padding there paints a black strip
 * beside their own background and steals columns from the PTY.
 */
export function gutterVisible(term: Terminal, showTimestamps: boolean): boolean {
  return showTimestamps && term.buffer.active.type === 'normal';
}

interface GutterEntry { marker: IMarker; time: string; isPrompt: boolean; decoration?: IDecoration }

/**
 * Renders OSC 7770 timestamps outside the terminal buffer. The packet occupies
 * zero cells, so line geometry always matches the PTY width exactly and mouse
 * selection can never reach a timestamp: the gutter lives in the element's
 * left padding with pointer events and text selection disabled.
 */
export class TerminalTimestampGutter {
  private entries: GutterEntry[] = [];
  private paletteKey = '';
  private metricsKey = '';
  private readonly oscDisposable: { dispose: () => void };

  constructor(private readonly terminal: Terminal, private readonly enabled: () => boolean, private readonly appearance: () => CustomAppearance = load) {
    this.oscDisposable = terminal.parser.registerOscHandler(7770, (data) => {
      if (!this.enabled()) return true;
      const match = data.match(/^(\d{2}:\d{2}:\d{2});(prompt|history)$/);
      if (!match) return true;
      const marker = terminal.registerMarker(0);
      if (marker.line < 0) { marker.dispose(); return true; }
      const entry: GutterEntry = { marker, time: match[1], isPrompt: match[2] === 'prompt' };
      marker.onDispose(() => {
        entry.decoration?.dispose();
        const index = this.entries.indexOf(entry);
        if (index >= 0) this.entries.splice(index, 1);
      });
      this.entries.push(entry);
      while (this.entries.length > MAX_ENTRIES) {
        const oldest = this.entries[0];
        oldest.marker.dispose();
        if (this.entries[0] === oldest) this.entries.shift();
      }
      return true;
    });
  }

  update() {
    if (!this.enabled()) { this.clearAll(); return; }
    if (this.terminal.buffer.active === this.terminal.buffer.alternate) { this.clearDecorations(); return; }
    const appearance = this.appearance();
    const paletteKey = appearance.currentTimestamp + '|' + appearance.historyTimestamp;
    const { width, height } = terminalCellSize(this.terminal);
    const options = this.terminal.options;
    const metricsKey = [width, height, options.fontFamily, options.fontSize, options.letterSpacing, options.lineHeight].join('|');
    if (paletteKey !== this.paletteKey || metricsKey !== this.metricsKey) {
      this.clearDecorations();
      this.paletteKey = paletteKey;
      this.metricsKey = metricsKey;
    }
    const buffer = this.terminal.buffer.active;
    const start = Math.max(0, buffer.viewportY - VIEWPORT_MARGIN);
    const end = buffer.viewportY + this.terminal.rows + VIEWPORT_MARGIN;
    for (const entry of this.entries) {
      if (entry.marker.isDisposed || entry.marker.line < 0) continue;
      if (entry.marker.line < start || entry.marker.line >= end) {
        entry.decoration?.dispose();
        entry.decoration = undefined;
        continue;
      }
      if (!entry.decoration) {
        const decoration = this.terminal.registerDecoration({ marker: entry.marker, x: 0, width: GUTTER_COLUMNS, layer: 'top' });
        if (!decoration) continue;
        entry.decoration = decoration;
        decoration.onDispose(() => { if (entry.decoration === decoration) entry.decoration = undefined; });
        decoration.onRender((element) => this.render(entry, element, appearance));
      }
      if (entry.decoration.element) this.render(entry, entry.decoration.element, appearance);
    }
  }

  private render(entry: GutterEntry, element: HTMLElement, appearance: CustomAppearance) {
    const { width, height } = terminalCellSize(this.terminal);
    if (!width) return;
    const pixels = Math.ceil(GUTTER_COLUMNS * width);
    const buffer = this.terminal.buffer.active;
    const current = entry.isPrompt && entry.marker.line === buffer.baseY + buffer.cursorY;
    element.textContent = '[' + entry.time + ']';
    const style = element.style;
    style.width = pixels + 'px';
    style.height = height ? height + 'px' : '';
    style.transform = 'translateX(-' + pixels + 'px)';
    style.fontFamily = this.terminal.options.fontFamily ?? '';
    style.fontSize = (this.terminal.options.fontSize ?? 13) + 'px';
    style.lineHeight = height ? height + 'px' : 'normal';
    style.letterSpacing = (this.terminal.options.letterSpacing ?? 0) + 'px';
    style.whiteSpace = 'pre';
    style.pointerEvents = 'none';
    style.userSelect = 'none';
    (style as CSSStyleDeclaration & { webkitUserSelect?: string }).webkitUserSelect = 'none';
    style.color = colorForRole(current ? 'currentTimestamp' : 'historyTimestamp', appearance);
  }

  private clearDecorations() {
    for (const entry of this.entries) { entry.decoration?.dispose(); entry.decoration = undefined; }
  }

  private clearAll() {
    for (const entry of [...this.entries]) entry.marker.dispose();
    this.entries = [];
    this.paletteKey = '';
    this.metricsKey = '';
  }

  dispose() {
    this.oscDisposable.dispose();
    this.clearAll();
  }
}
