import type { Terminal } from '@xterm/xterm';

/** '[HH:MM:SS] ' occupies eleven cells at the start of every stamped row. */
export const TIMESTAMP_CELLS = 11;
const STAMP = /^\[\d{2}:\d{2}:\d{2}\] /;

type CellMetrics = { _core?: { _renderService?: { dimensions?: { css?: { cell?: { width?: number; height?: number } } } } } };

export function lineHasTimestamp(term: Terminal, bufferY: number): boolean {
  const line = term.buffer.active.getLine(bufferY);
  return Boolean(line && !line.isWrapped && STAMP.test(line.translateToString(true)));
}

/**
 * Selection text without the injected gutter timestamps. xterm joins wrapped
 * rows without newlines, so each '\n' segment maps to one logical buffer line;
 * a segment is stripped only when that line really carries an injected stamp.
 */
export function selectionTextWithoutTimestamps(term: Terminal, enabled: boolean): string {
  const raw = term.getSelection();
  const position = term.getSelectionPosition();
  if (!enabled || !raw || !position) return raw;
  const buffer = term.buffer.active;
  const stamped: boolean[] = [];
  for (let y = position.start.y; y <= position.end.y; y += 1) {
    const line = buffer.getLine(y);
    if (!line) continue;
    if (!stamped.length || !line.isWrapped) stamped.push(!line.isWrapped && STAMP.test(line.translateToString(true)));
  }
  return raw.split('\n').map((segment, index) => {
    if (!stamped[index]) return segment;
    if (index === 0) {
      const skip = Math.max(0, TIMESTAMP_CELLS - position.start.x);
      return skip ? segment.slice(skip) : segment;
    }
    return segment.replace(STAMP, '');
  }).join('\n');
}

/**
 * Clip xterm's selection highlight rectangles so the timestamp gutter never
 * lights up. Rectangles are recreated on every selection change; the original
 * geometry is cached per element so repeated passes stay idempotent.
 */
export function clipSelectionRects(term: Terminal, host: HTMLElement): void {
  const cell = (term as unknown as CellMetrics)._core?._renderService?.dimensions?.css?.cell;
  const cellWidth = cell?.width ?? 0;
  const cellHeight = cell?.height ?? 0;
  if (!cellWidth || !cellHeight) return;
  const gutter = TIMESTAMP_CELLS * cellWidth;
  host.querySelectorAll<HTMLElement>('.xterm-selection > div').forEach((rect) => {
    if (rect.dataset.lucasLeft === undefined) {
      rect.dataset.lucasLeft = String(parseFloat(rect.style.left) || 0);
      rect.dataset.lucasWidth = String(parseFloat(rect.style.width) || 0);
    }
    const left = Number(rect.dataset.lucasLeft);
    const width = Number(rect.dataset.lucasWidth);
    const row = Math.round((parseFloat(rect.style.top) || 0) / cellHeight);
    const stamped = lineHasTimestamp(term, term.buffer.active.viewportY + row);
    const nextLeft = stamped && left < gutter ? gutter : left;
    const nextWidth = stamped && left < gutter ? Math.max(0, width - (gutter - left)) : width;
    if ((parseFloat(rect.style.left) || 0) !== nextLeft) rect.style.left = `${nextLeft}px`;
    if ((parseFloat(rect.style.width) || 0) !== nextWidth) rect.style.width = `${nextWidth}px`;
  });
}

/** Watches selection repaints and keeps the gutter unhighlighted. */
export function installSelectionTimestampClip(term: Terminal, host: HTMLElement, enabled: () => boolean): { refresh: () => void; dispose: () => void } {
  const refresh = () => { if (enabled()) clipSelectionRects(term, host); };
  const observer = new MutationObserver(refresh);
  // The renderer creates '.xterm-selection' lazily, so watch the whole host;
  // refresh is a no-op while no selection rectangles exist.
  observer.observe(host, { childList: true, subtree: true, attributes: true, attributeFilter: ['style'] });
  return { refresh, dispose: () => observer.disconnect() };
}
