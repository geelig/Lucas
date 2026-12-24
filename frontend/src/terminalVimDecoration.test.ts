import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { Terminal } from '@xterm/xterm';
import { load } from './appearance';
import { TerminalVimDecoration, vimSyntaxSpans } from './terminalVimDecoration';

const tokens = (text: string) => vimSyntaxSpans(text).map((span) => ({
  text: text.slice(span.start, span.end),
  role: span.role,
}));

describe('Vim code syntax', () => {
  it.each([
    ['def greet(name):\n', 'def', 'keyword'],
    ['if [ "$READY" = true ]; then echo 42; fi # comment', '# comment', 'comment'],
    ['func main() { var ready bool = true // comment }', 'func', 'keyword'],
    ['const ready = true; // comment', 'const', 'keyword'],
    ['public static void main(String[] args) { boolean ok = false; }', 'public', 'keyword'],
    ['static int main(void) { return 0; } /* comment */', 'static', 'keyword'],
  ])('recognizes common language tokens in %s', (text, token, role) => {
    expect(tokens(text)).toContainEqual({ text: token, role });
  });

  it('colors comments, both string styles, numbers and booleans without overlaps', () => {
    const text = 'def total(count=42): return "value" + \'text\' # true is not code';
    expect(tokens(text)).toEqual(expect.arrayContaining([
      { text: 'def', role: 'keyword' },
      { text: 'return', role: 'keyword' },
      { text: '42', role: 'number' },
      { text: '"value"', role: 'string' },
      { text: "'text'", role: 'string' },
      { text: '# true is not code', role: 'comment' },
    ]));
    expect(tokens(text)).not.toContainEqual({ text: 'true', role: 'keyword' });
    const spans = vimSyntaxSpans(text);
    expect(spans.every((span, index) => index === 0 || spans[index - 1].end <= span.start)).toBe(true);
  });

  it('does not mistake C preprocessor directives for shell comments', () => {
    const text = '#include <stdio.h>';
    expect(tokens(text)).toContainEqual({ text: '#include', role: 'preprocessor' });
    expect(tokens(text)).not.toContainEqual({ text, role: 'comment' });
  });

  it('recognizes language booleans and null values as constants', () => {
    for (const value of ['true', 'false', 'True', 'False', 'None', 'nil', 'null', 'nullptr']) {
      expect(tokens(`value = ${value}`)).toContainEqual({ text: value, role: 'constant' });
    }
  });

  it.each([
    ['MAX_RETRIES = 10', 'MAX_RETRIES', 'constant'],
    ['var count int = 0', 'int', 'typeName'],
    ['items []string = nil', 'string', 'typeName'],
    ['Result = compute(42)', 'compute', 'function'],
    ['total += count', '+=', 'operator'],
    ['echo $HOME ${PATH}', '$HOME', 'variable'],
    ['echo $HOME ${PATH}', '${PATH}', 'variable'],
    ['<div class="x">', '<div', 'tag'],
    ['@staticmethod', '@staticmethod', 'preprocessor'],
    ['user.name = "x"', 'name', 'property'],
    ['// note', '// note', 'comment'],
    ['/* block */ int x;', '/* block */', 'comment'],
    ['type Client struct {', 'Client', 'typeName'],
  ])('assigns the expanded category for %s', (text, token, role) => {
    expect(tokens(text)).toContainEqual({ text: token, role });
  });
});

const write = (terminal: Terminal, data: string) => new Promise<void>((resolve) => terminal.write(data, resolve));

interface Registration {
  row: number;
  x: number | undefined;
  width: number | undefined;
  color: string | undefined;
  disposed: boolean;
}

function captureRegistrations(terminal: Terminal): Registration[] {
  const registrations: Registration[] = [];
  const original = terminal.registerDecoration.bind(terminal);
  terminal.registerDecoration = (options) => {
    const decoration = original(options);
    if (decoration) {
      const item: Registration = {
        row: options.marker.line,
        x: options.x,
        width: options.width,
        color: options.foregroundColor,
        disposed: false,
      };
      decoration.onDispose(() => { item.disposed = true; });
      registrations.push(item);
    }
    return decoration;
  };
  return registrations;
}

describe('TerminalVimDecoration', () => {
  it('decorates visible Vim code but not empty tildes or status lines', async () => {
    const terminal = new Terminal({ allowProposedApi: true, cols: 100, rows: 7 });
    await write(terminal, '\x1b[?1049h\x1b[H\x1b[2Jdef total(count=42):\r\n    return "value"\r\n# comment\r\n~\r\n-- INSERT --\r\n"demo.py" 4L, 80B');
    const registrations = captureRegistrations(terminal);
    const palette = { ...load(), keyword: '#101112', string: '#202122', number: '#303132', muted: '#404142', comment: '#404142' };
    const decorator = new TerminalVimDecoration(terminal, () => true, () => palette);
    const cursorBefore = [terminal.buffer.active.cursorX, terminal.buffer.active.cursorY];
    decorator.update();
    expect(registrations.map((item) => item.color)).toEqual(expect.arrayContaining(['#101112', '#202122', '#303132', '#404142']));
    expect(registrations.every((item) => item.row >= 0 && item.row <= 2)).toBe(true);
    expect([terminal.buffer.active.cursorX, terminal.buffer.active.cursorY]).toEqual(cursorBefore);
    decorator.dispose();
    terminal.dispose();
  });

  it('leaves normal shell output and non-Vim alternate screens unchanged', async () => {
    const terminal = new Terminal({ allowProposedApi: true, cols: 100, rows: 5 });
    await write(terminal, 'def total(): return 42\r\n~');
    const registrations = captureRegistrations(terminal);
    const decorator = new TerminalVimDecoration(terminal, () => true);
    decorator.update();
    expect(registrations).toHaveLength(0);
    await write(terminal, '\x1b[?1049h\x1b[H\x1b[2Jconst answer = 42\r\n~\r\nfile.txt (END)');
    decorator.update();
    expect(registrations).toHaveLength(0);
    decorator.dispose();
    terminal.dispose();
  });

  it('does not cover foreground colors supplied by Vim or the server', async () => {
    const terminal = new Terminal({ allowProposedApi: true, cols: 100, rows: 4 });
    await write(terminal, '\x1b[?1049h\x1b[H\x1b[2J\x1b[31mdef\x1b[0m \x1b[34mreturn\x1b[0m "value"\r\n~\r\n"demo.py" 1L, 20B');
    const registrations = captureRegistrations(terminal);
    const decorator = new TerminalVimDecoration(terminal, () => true);
    decorator.update();
    expect(registrations.some((item) => item.row === 0 && item.x === 0)).toBe(false);
    expect(registrations.some((item) => item.row === 0 && item.x === 4)).toBe(false);
    expect(registrations.some((item) => item.row === 0 && item.x === 11 && item.width === 7)).toBe(true);
    decorator.dispose();
    terminal.dispose();
  });

  it('recognizes Vim colored non-text tildes without a persistent status line', async () => {
    const terminal = new Terminal({ allowProposedApi: true, cols: 100, rows: 4 });
    await write(terminal, '\x1b[?1049h\x1b[H\x1b[2Jconst ready = true;\r\n\x1b[94m~\x1b[0m');
    const registrations = captureRegistrations(terminal);
    const decorator = new TerminalVimDecoration(terminal, () => true);
    decorator.update();
    expect(registrations.length).toBeGreaterThan(0);
    decorator.dispose();
    terminal.dispose();
  });

  it('paints relative line numbers with the dedicated lineNumber color', async () => {
    const terminal = new Terminal({ allowProposedApi: true, cols: 100, rows: 5 });
    await write(terminal, '\x1b[?1049h\x1b[H\x1b[2J  1 def greet():\r\n~\r\n"demo.py" 2L, 20B');
    const registrations = captureRegistrations(terminal);
    const palette = { ...load(), lineNumber: '#505152', keyword: '#101112' };
    const decorator = new TerminalVimDecoration(terminal, () => true, () => palette);
    decorator.update();
    const gutter = registrations.find((item) => item.color === '#505152');
    expect(gutter).toBeDefined();
    expect(gutter?.row).toBe(0);
    expect(gutter?.x).toBe(2);
    expect(gutter?.width).toBe(1);
    decorator.dispose();
    terminal.dispose();
  });

  it('colors Vim sessions whose messages are translated to Chinese', async () => {
    const terminal = new Terminal({ allowProposedApi: true, cols: 100, rows: 6 });
    await write(terminal, '\x1b[?1049h\x1b[H\x1b[2Jdef total(count=42):\r\n    return "文本"\r\n~\r\n-- 插入 --');
    const registrations = captureRegistrations(terminal);
    const decorator = new TerminalVimDecoration(terminal, () => true);
    decorator.update();
    expect(registrations.length).toBeGreaterThan(0);
    decorator.dispose();
    terminal.dispose();
  });

  it('recognizes Vim 8 character counts and Chinese file summaries without a mode line', async () => {
    for (const summary of ['"demo.py" 4L, 80C', '"演示.py" 4行, 80字节', '"报告.txt" 12行，345字符']) {
      const terminal = new Terminal({ allowProposedApi: true, cols: 100, rows: 5 });
      await write(terminal, `\x1b[?1049h\x1b[H\x1b[2Jconst ready = true;\r\n~\r\n${summary}`);
      const registrations = captureRegistrations(terminal);
      const decorator = new TerminalVimDecoration(terminal, () => true);
      decorator.update();
      expect(registrations.length).toBeGreaterThan(0);
      decorator.dispose();
      terminal.dispose();
    }
  });

  it('recognizes new-file messages and Chinese ruler positions', async () => {
    for (const status of ['[新文件]', '[New File]', '1,1 全部']) {
      const terminal = new Terminal({ allowProposedApi: true, cols: 100, rows: 5 });
      await write(terminal, `\x1b[?1049h\x1b[H\x1b[2Jvar answer = 42;\r\n~\r\n${status}`);
      const registrations = captureRegistrations(terminal);
      const decorator = new TerminalVimDecoration(terminal, () => true);
      decorator.update();
      expect(registrations.length).toBeGreaterThan(0);
      decorator.dispose();
      terminal.dispose();
    }
  });

  it('caches unchanged rows, honors the switch and releases everything on exit', async () => {
    const terminal = new Terminal({ allowProposedApi: true, cols: 100, rows: 5 });
    await write(terminal, '\x1b[?1049h\x1b[H\x1b[2Jconst ready = true;\r\nreturn 42;\r\n~\r\n"demo.js" 2L, 30B');
    const registrations = captureRegistrations(terminal);
    let enabled = true;
    const decorator = new TerminalVimDecoration(terminal, () => enabled);
    decorator.update();
    const initialCount = registrations.length;
    expect(initialCount).toBeGreaterThan(0);
    decorator.update();
    expect(registrations).toHaveLength(initialCount);
    enabled = false;
    decorator.update();
    expect(registrations.every((item) => item.disposed)).toBe(true);
    expect(terminal.markers).toHaveLength(0);
    enabled = true;
    decorator.update();
    expect(registrations.length).toBeGreaterThan(initialCount);
    await write(terminal, '\x1b[?1049l');
    decorator.update();
    expect(registrations.every((item) => item.disposed)).toBe(true);
    expect(terminal.markers).toHaveLength(0);
    decorator.dispose();
    terminal.dispose();
  });
});

describe('TerminalView Vim wiring', () => {
  it('uses vimEnhancedColors and refreshes and disposes with the other decorations', () => {
    const source = readFileSync(new URL('./components/TerminalView.tsx', import.meta.url), 'utf8');
    expect(source).toContain('new TerminalVimDecoration');
    expect(source).toContain('preferencesRef.current.vimEnhancedColors');
    // Decorations run once per animation frame, never per parsed chunk.
    expect(source).toMatch(/const runDecorations = \(\) => \{[^}]*vimDecoration\.update\(\)/s);
    expect(source).toContain('term.onWriteParsed(() => scheduleDecorations())');
    expect(source).toContain('term.onRender(() => scheduleDecorations())');
    expect(source).toContain('vimDecoration.dispose()');
    expect(source).toContain('[preferences.vimEnhancedColors]');
    expect(source).toContain('onOutput: (data) => flow.push(data, { zmodem: true })');
  });
});
