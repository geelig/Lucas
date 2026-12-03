import type { IDisposable, Terminal } from '@xterm/xterm';

// ncurses "clear" sends ESC[H ESC[2J ESC[3J. xterm's built-in ED2 erases the
// visible rows and ED3 trims the scrollback, so after clear the user can no
// longer scroll up. This parser-level hook keeps that history: ED2 pushes the
// viewport into the scrollback before blanking it, and ED3 becomes a no-op.
// The alternate screen and custom scroll regions always fall back to the
// native behavior, byte for byte.

interface BufferLineLike {
  isWrapped: boolean;
  copyFrom(line: BufferLineLike): void;
  translateToString(trimRight?: boolean): string;
}

interface BufferLike {
  lines: { length: number; get(index: number): BufferLineLike | undefined };
  x: number;
  y: number;
  ybase: number;
  ydisp: number;
  scrollTop: number;
  scrollBottom: number;
  getBlankLine(attr: unknown, isWrapped?: boolean): BufferLineLike;
}

interface ScrollCore {
  _bufferService: {
    buffer: BufferLike;
    buffers: { active: unknown; normal: unknown };
    rows: number;
    isUserScrolling: boolean;
    scroll(eraseAttr: unknown, isWrapped?: boolean): void;
  };
  _inputHandler: {
    _eraseAttrData(): unknown;
    _onScroll: { fire(value: number): void };
    markRangeDirty(start: number, end: number): void;
  };
}

export function installScrollbackPreserver(term: Terminal, enabled: () => boolean): IDisposable {
  // No prefix: DECSED (CSI ? … J) keeps the built-in handler.
  return term.parser.registerCsiHandler({ final: 'J' }, (params) => {
    if (!enabled()) return false;
    const first = params.length ? params[0] : 0;
    if (typeof first !== 'number' || (first !== 2 && first !== 3)) return false;
    const core = (term as unknown as { _core?: ScrollCore })._core;
    if (!core) return false;
    const bs = core._bufferService;
    const buffer = bs.buffer;
    if (bs.buffers.active !== bs.buffers.normal) return false;
    if (buffer.scrollTop !== 0 || buffer.scrollBottom !== bs.rows - 1) return false;
    // ED3 only asks to drop the scrollback: keep everything as it is.
    if (first === 3) return true;
    const input = core._inputHandler;
    const eraseAttr = input._eraseAttrData();
    // ED2: move the visible rows into history instead of erasing them. A
    // blank viewport falls through to the native handler, so repeated
    // clears never stack empty rows.
    let used = 0;
    for (let row = 0; row < bs.rows; row++) {
      const line = buffer.lines.get(buffer.ybase + row);
      if (line && line.translateToString(true).length > 0) used = row + 1;
    }
    if (used === 0) return false;
    for (let i = 0; i < used; i++) bs.scroll(eraseAttr);
    const blank = buffer.getBlankLine(eraseAttr);
    for (let row = 0; row < bs.rows; row++) {
      const line = buffer.lines.get(buffer.ybase + row);
      if (line) { line.copyFrom(blank); line.isWrapped = false; }
    }
    // Native ED2 leaves the cursor where it was; keep that contract.
    bs.isUserScrolling = false;
    buffer.ydisp = buffer.ybase;
    input.markRangeDirty(0, bs.rows - 1);
    input._onScroll.fire(0);
    return true;
  });
}
