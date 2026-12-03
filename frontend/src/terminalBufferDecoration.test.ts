import { describe, expect, it } from 'vitest';
import { Terminal } from '@xterm/xterm';
import { listingSpans, TerminalBufferDecorator } from './terminalBufferDecoration';
import { colorForRole, load } from './appearance';

describe('terminal display decorations', () => {
  it('re-registers existing visible rows with a changed palette without writing or moving the cursor', async () => {
    const terminal = new Terminal({ allowProposedApi: true, cols: 120, rows: 2, scrollback: 10 });
    await new Promise<void>((resolve) => terminal.write('old\r\nolder\r\n-rw-r--r-- 1 用户 用户 12 6月 26 2021 文档.md\r\n[root@host ~]$ custom-tool --help', resolve));
    let palette = { ...load(), owner: '#112233', command: '#223344', fileDocument: '#334455' };
    const registrations: { color?: string; x?: number; width?: number; disposed: boolean }[] = [];
    const original = terminal.registerDecoration.bind(terminal);
    terminal.registerDecoration = (options) => {
      const decoration = original(options);
      if (decoration) {
        const item = { color: options.foregroundColor, x: options.x, width: options.width, disposed: false };
        decoration.onDispose(() => { item.disposed = true; });
        registrations.push(item);
      }
      return decoration;
    };
    const decorator = new TerminalBufferDecorator(terminal, () => true, () => palette);
    const buffer = terminal.buffer.active;
    const snapshot = () => [buffer.cursorX, buffer.cursorY, buffer.baseY, buffer.viewportY, ...Array.from({ length: buffer.length }, (_, row) => buffer.getLine(row)?.translateToString(true))];
    const before = snapshot();
    decorator.update();
    expect(registrations).toEqual(expect.arrayContaining([
      expect.objectContaining({ color: '#112233', x: 13, width: 4 }),
      expect.objectContaining({ color: '#334455', width: 7 }),
      expect.objectContaining({ color: '#223344', width: 11 }),
      expect.objectContaining({ color: palette.promptUser }),
      expect.objectContaining({ color: palette.promptHost }),
    ]));
    const count = registrations.length;
    palette = { ...palette, owner: '#445566', command: '#556677', fileDocument: '#667788' };
    decorator.update();
    expect(registrations.slice(0, count).every((item) => item.disposed)).toBe(true);
    expect(registrations.slice(count).map((item) => item.color)).toEqual(expect.arrayContaining(['#445566', '#556677', '#667788']));
    expect(snapshot()).toEqual(before);
    expect(terminal.buffer.active).toBe(buffer);
    decorator.dispose();
    expect(terminal.markers).toHaveLength(0);
    terminal.dispose();
  });

  it('refreshes current and historical timestamps independently from semantic colors', async () => {
    const terminal = new Terminal({ allowProposedApi: true, cols: 100, rows: 3 });
    await new Promise<void>((resolve) => terminal.write('[12:34:56] [root@host ~]$ old-command\r\n[12:34:57] output\r\n[12:34:58] [root@host ~]$ new-command', resolve));
    let semantic = true;
    let palette = { ...load(), historyTimestamp: '#112233', currentTimestamp: '#223344' };
    const registrations: { color?: string; row: number; disposed: boolean }[] = [];
    const original = terminal.registerDecoration.bind(terminal);
    terminal.registerDecoration = (options) => {
      const decoration = original(options);
      if (decoration) {
        const item = { color: options.foregroundColor, row: options.marker.line, disposed: false };
        decoration.onDispose(() => { item.disposed = true; });
        registrations.push(item);
      }
      return decoration;
    };
    const decorator = new TerminalBufferDecorator(terminal, () => semantic, () => palette);
    decorator.update();
    semantic = false;
    decorator.update();
    expect(registrations.filter((item) => !item.disposed)).toEqual([
      expect.objectContaining({ color: '#112233', row: 0 }),
      expect.objectContaining({ color: '#112233', row: 1 }),
      expect.objectContaining({ color: '#223344', row: 2 }),
    ]);
    palette = { ...palette, historyTimestamp: '#445566', currentTimestamp: '#556677' };
    decorator.update();
    expect(registrations.filter((item) => !item.disposed).map((item) => item.color)).toEqual(['#445566', '#445566', '#556677']);
    await new Promise<void>((resolve) => terminal.write('\r\n', resolve));
    decorator.update();
    expect(registrations.filter((item) => !item.disposed).every((item) => item.color === '#445566')).toBe(true);
    decorator.dispose();
    terminal.dispose();
  });
  it('parses English dates and all requested field roles from the visible line', () => {
    const text = '[12:15:58] -rw-rw-r-- 1 tomcat tomcat 107 Aug 5 2021 token?appId=10000000002';
    const spans = listingSpans(text).map((span) => ({ ...span, text: text.slice(span.start, span.end) }));
    expect(spans).toEqual(expect.arrayContaining([
      expect.objectContaining({ text: 'r', role: 'permissionRead' }),
      expect.objectContaining({ text: 'w', role: 'permissionWrite' }),
      expect.objectContaining({ text: 'tomcat', role: 'owner' }),
      expect.objectContaining({ text: 'tomcat', role: 'group' }),
      expect.objectContaining({ text: '107', role: 'size' }),
      expect.objectContaining({ text: 'Aug', role: 'date' }),
      expect.objectContaining({ text: '5', role: 'dateDay' }),
      expect.objectContaining({ text: '2021', role: 'dateYear' }),
    ]));
    expect(spans.at(-1)).toEqual(expect.objectContaining({ role: 'fileName', text: 'token?appId=10000000002' }));
  });

  it('parses the real SELinux suffix and Chinese date', () => {
    const text = 'drwx------. 12 renew renew 4096 6月  26 11:13 .';
    const spans = listingSpans(text);
    expect(spans[0]).toEqual({ start: 0, end: 1, role: 'permission' });
    expect(spans.at(-1)?.role).toBe('fileDirectory');
    expect(text.slice(spans.at(-1)!.start, spans.at(-1)!.end)).toBe('.');
    expect(spans.some((span) => span.role === 'dateYear' && text.slice(span.start, span.end) === '11:13')).toBe(true);
    expect(spans.some((span) => text.slice(span.start, span.end) === '.' && span.role === 'permissionDash')).toBe(true);
    expect(spans.some((span) => text.slice(span.start, span.end) === '26' && span.role === 'dateDay')).toBe(true);
  });

  it.each([
    ['drwxr-xr-x', 'projects', 'fileDirectory'],
    ['-rw-r--r--', 'backup.rar', 'fileArchive'],
    ['-rwxr-xr-x', 'server', 'fileExecutable'],
    ['lrwxrwxrwx', 'current', 'fileSymlink'],
    ['-rw-r--r--', 'README.md', 'fileDocument'],
    ['-rw-r--r--', 'main.go', 'fileSource'],
    ['-rw-r--r--', 'photo.jpg', 'fileMedia'],
    ['-rw-r--r--', 'notes', 'fileName'],
  ] as const)('decorates %s with the shared filename role', (permissions, name, role) => {
    const text = permissions + ' 1 renew renew 46 Jan 29 2021 ' + name;
    const span = listingSpans(text).at(-1);
    expect(span?.role).toBe(role);
    expect(text.slice(span!.start, span!.end)).toBe(name);
  });

  it('registers foreground decorations on actual xterm rows without duplicates', async () => {
    const terminal = new Terminal({ allowProposedApi: true, cols: 160, rows: 3 });
    await new Promise<void>((resolve) => terminal.write('\x1b[0m-rw-rw-r-- 1 tomcat tomcat 107 Aug 5 2021 \x1b[38;5;27mtoken\x1b[0m', resolve));
    const registrations: { color?: string; dispose: () => void }[] = [];
    const original = terminal.registerDecoration.bind(terminal);
    terminal.registerDecoration = (options) => {
      const decoration = original(options);
      if (decoration) registrations.push({ color: options.foregroundColor, dispose: () => decoration.dispose() });
      return decoration;
    };
    const decorator = new TerminalBufferDecorator(terminal, () => true);
    decorator.update();
    expect(registrations.map((item) => item.color)).toEqual(expect.arrayContaining([
      colorForRole('permissionRead', load()), colorForRole('permissionWrite', load()),
      colorForRole('owner', load()), colorForRole('date', load()),
    ]));
    const count = registrations.length;
    decorator.update();
    expect(registrations).toHaveLength(count);
    decorator.dispose();
    terminal.dispose();
  });

  it('registers command and option colors on actual xterm rows', async () => {
    const terminal = new Terminal({ allowProposedApi: true, cols: 80, rows: 2 });
    await new Promise<void>((resolve) => terminal.write('\x1b[0mgit status --short', resolve));
    const colors: (string | undefined)[] = [];
    const original = terminal.registerDecoration.bind(terminal);
    terminal.registerDecoration = (options) => {
      const decoration = original(options);
      if (decoration) colors.push(options.foregroundColor);
      return decoration;
    };
    const decorator = new TerminalBufferDecorator(terminal, () => true);
    decorator.update();
    expect(colors).toEqual(expect.arrayContaining([colorForRole('command', load()), colorForRole('option', load())]));
    decorator.dispose();
    terminal.dispose();
  });

  it('colors completion columns but never repaints server-colored cells', async () => {
    const terminal = new Terminal({ allowProposedApi: true, cols: 120, rows: 2 });
    await new Promise<void>((resolve) => terminal.write('[13:56:44] \x1b[01;32mcrontab\x1b[0m          cron.d/          krb5.conf', resolve));
    const registrations: { color?: string; x?: number; width?: number }[] = [];
    const original = terminal.registerDecoration.bind(terminal);
    terminal.registerDecoration = (options) => {
      const decoration = original(options);
      if (decoration) registrations.push({ color: options.foregroundColor, x: options.x, width: options.width });
      return decoration;
    };
    const palette = load();
    const decorator = new TerminalBufferDecorator(terminal, () => true);
    decorator.update();
    const text = terminal.buffer.active.getLine(0)!.translateToString(true);
    // The server's green crontab cells receive no foreground decoration.
    const crontabStart = text.indexOf('crontab');
    expect(registrations.some((item) => (item.x ?? 0) < crontabStart + 7 && (item.x ?? 0) + (item.width ?? 0) > crontabStart && item.color !== palette.historyTimestamp)).toBe(false);
    expect(registrations).toEqual(expect.arrayContaining([
      expect.objectContaining({ color: palette.fileDirectory, x: text.indexOf('cron.d/'), width: 7 }),
      expect.objectContaining({ color: palette.fileDocument, x: text.indexOf('krb5.conf'), width: 9 }),
      expect.objectContaining({ color: palette.historyTimestamp, x: 0, width: 10 }),
    ]));
    decorator.dispose();
    terminal.dispose();
  });
});
