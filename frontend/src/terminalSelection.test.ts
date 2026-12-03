import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { selectionTextWithoutTimestamps, clipSelectionRects, lineHasTimestamp, TIMESTAMP_CELLS } from './terminalSelection';
import type { Terminal } from '@xterm/xterm';

type FakeLine = { text: string; isWrapped: boolean };

function fakeTerminal(lines: FakeLine[], options: { selection?: string; start?: { x: number; y: number }; end?: { x: number; y: number }; viewportY?: number }) {
  return {
    getSelection: () => options.selection ?? '',
    getSelectionPosition: () => (options.start && options.end ? { start: options.start, end: options.end } : undefined),
    buffer: { active: {
      viewportY: options.viewportY ?? 0,
      getLine: (y: number) => {
        const line = lines[y];
        return line ? { isWrapped: line.isWrapped, translateToString: () => line.text } : undefined;
      },
    } },
  } as unknown as Terminal;
}

describe('selection without injected timestamps', () => {
  const lines: FakeLine[] = [
    { text: '[17:31:53] 286M 132databases.sql', isWrapped: false },
    { text: '[17:31:53] 8.0K confd.tar.gz', isWrapped: false },
    { text: '[17:31:53] plain line', isWrapped: false },
  ];

  it('strips the gutter from every selected line', () => {
    const term = fakeTerminal(lines, { selection: '[17:31:53] 286M 132databases.sql\n[17:31:53] 8.0K confd.tar.gz', start: { x: 0, y: 0 }, end: { x: 27, y: 1 } });
    expect(selectionTextWithoutTimestamps(term, true)).toBe('286M 132databases.sql\n8.0K confd.tar.gz');
  });

  it('trims only the remaining gutter cells when the selection starts mid-stamp', () => {
    const term = fakeTerminal(lines, { selection: ':31:53] 286M 132databases.sql\n[17:31:53] 8.0K confd.tar.gz', start: { x: 3, y: 0 }, end: { x: 27, y: 1 } });
    expect(selectionTextWithoutTimestamps(term, true)).toBe('286M 132databases.sql\n8.0K confd.tar.gz');
  });

  it('keeps content untouched when the selection starts after the gutter', () => {
    const term = fakeTerminal(lines, { selection: '286M 132databases.sql', start: { x: 11, y: 0 }, end: { x: 32, y: 0 } });
    expect(selectionTextWithoutTimestamps(term, true)).toBe('286M 132databases.sql');
  });

  it('keeps real bracketed content that only looks similar', () => {
    const real = [{ text: '[17:31:53]x content', isWrapped: false }];
    const term = fakeTerminal(real, { selection: '[17:31:53]x content', start: { x: 0, y: 0 }, end: { x: 19, y: 0 } });
    expect(selectionTextWithoutTimestamps(term, true)).toBe('[17:31:53]x content');
  });

  it('returns raw text when timestamps are disabled or nothing is selected', () => {
    const term = fakeTerminal(lines, { selection: '[17:31:53] plain line', start: { x: 0, y: 2 }, end: { x: 21, y: 2 } });
    expect(selectionTextWithoutTimestamps(term, false)).toBe('[17:31:53] plain line');
    const empty = fakeTerminal(lines, {});
    expect(selectionTextWithoutTimestamps(empty, true)).toBe('');
  });

  it('maps wrapped rows to one logical segment', () => {
    const wrapped: FakeLine[] = [
      { text: '[17:31:53] long name part one', isWrapped: false },
      { text: ' part two', isWrapped: true },
      { text: '[17:31:53] next row', isWrapped: false },
    ];
    const term = fakeTerminal(wrapped, { selection: '[17:31:53] long name part one part two\n[17:31:53] next row', start: { x: 0, y: 0 }, end: { x: 19, y: 2 } });
    expect(selectionTextWithoutTimestamps(term, true)).toBe('long name part one part two\nnext row');
  });
});

describe('selection highlight clipping', () => {
  function fakeHost(rects: { left: number; width: number; top: number }[]) {
    const elements = rects.map((rect) => ({
      dataset: {} as Record<string, string>,
      style: { left: `${rect.left}px`, width: `${rect.width}px`, top: `${rect.top}px` },
    }));
    return {
      elements,
      querySelectorAll: () => elements,
    } as unknown as HTMLElement & { elements: typeof elements };
  }

  const cell = { _core: { _renderService: { dimensions: { css: { cell: { width: 8, height: 17 } } } } } };

  it('moves stamped-row rectangles right of the gutter and stays idempotent', () => {
    const lines: FakeLine[] = [
      { text: '[17:31:53] output row', isWrapped: false },
      { text: 'no stamp here', isWrapped: false },
    ];
    const term = { ...fakeTerminal(lines, {}), ...cell } as unknown as Terminal;
    const host = fakeHost([{ left: 0, width: 400, top: 0 }, { left: 0, width: 400, top: 17 }]);
    clipSelectionRects(term, host);
    expect(host.elements[0].style.left).toBe(`${TIMESTAMP_CELLS * 8}px`);
    expect(host.elements[0].style.width).toBe(`${400 - TIMESTAMP_CELLS * 8}px`);
    expect(host.elements[1].style.left).toBe('0px');
    clipSelectionRects(term, host);
    expect(host.elements[0].style.left).toBe(`${TIMESTAMP_CELLS * 8}px`);
    expect(host.elements[0].style.width).toBe(`${400 - TIMESTAMP_CELLS * 8}px`);
  });

  it('never touches rectangles that already start after the gutter', () => {
    const lines: FakeLine[] = [{ text: '[17:31:53] output row', isWrapped: false }];
    const term = { ...fakeTerminal(lines, {}), ...cell } as unknown as Terminal;
    const host = fakeHost([{ left: 160, width: 120, top: 0 }]);
    clipSelectionRects(term, host);
    expect(host.elements[0].style.left).toBe('160px');
    expect(host.elements[0].style.width).toBe('120px');
    expect(lineHasTimestamp(term, 0)).toBe(true);
    expect(lineHasTimestamp(term, 5)).toBe(false);
  });

  it('wires clipboard copy, native copy capture and the clip observer in TerminalView', () => {
    const source = readFileSync(new URL('./components/TerminalView.tsx', import.meta.url), 'utf8');
    expect(source).toContain('selectionTextWithoutTimestamps(term, preferencesRef.current.showTimestamps)');
    expect(source).toContain('installSelectionTimestampClip(term, host.current');
    expect(source).toContain("addEventListener('copy', copyInterceptor, true)");
    expect(source).toContain('selectionClip.dispose()');
  });
});
