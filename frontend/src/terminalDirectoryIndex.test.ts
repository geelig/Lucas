import { describe, expect, it } from 'vitest';
import { Terminal } from '@xterm/xterm';
import type { FileEntry } from './types';
import { colorForRole, load } from './appearance';
import { colorizePlainLine, SemanticTerminalStream } from './terminalSemantic';
import { TerminalBufferDecorator } from './terminalBufferDecoration';
import { buildSnapshot, directoryListingSpans, entryRole, TerminalDirectoryIndex, upgradeSpansWithDirectory } from './terminalDirectoryIndex';
import { genericSyntaxSpans } from './terminalSyntax';

const entry = (name: string, extra: Partial<FileEntry> = {}): FileEntry => ({ name, path: '/u8chome/' + name, isDir: false, size: 1, ...extra });
const entries: FileEntry[] = [
  entry('ant', { isDir: true }),
  entry('api', { isDir: true }),
  entry('starter.jar'),
  entry('root.sh', { permissions: '-rwxr-xr-x' }),
  entry('desktop.ini'),
  entry('backup.tar.gz'),
  entry('current', { symlink: true }),
  entry('notes'),
];
const snapshot = buildSnapshot('/u8chome', entries);
const palette = load();
const fg = (role: Parameters<typeof colorForRole>[0], value: string) => {
  const hex = colorForRole(role, palette);
  const rgb = [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16)).join(';');
  return '\x1b[38;2;' + rgb + 'm' + value;
};

describe('directory-backed terminal colors', () => {
  it('classifies entries from real metadata, not name guesses', () => {
    expect(entryRole(entries[0])).toBe('fileDirectory');
    expect(entryRole(entries[3])).toBe('fileExecutable');
    expect(entryRole(entries[5])).toBe('fileArchive');
    expect(entryRole(entries[6])).toBe('fileSymlink');
    expect(entryRole(entries[7])).toBe('fileName');
  });

  it('colors bare ls names by their true type, including extension-less directories', () => {
    expect(colorizePlainLine('[14:12:01] ant', palette, snapshot)).toContain(fg('fileDirectory', 'ant'));
    expect(colorizePlainLine('[14:12:01] api', palette, snapshot)).toContain(fg('fileDirectory', 'api'));
    expect(colorizePlainLine('root.sh', palette, snapshot)).toContain(fg('fileExecutable', 'root.sh'));
    expect(colorizePlainLine('starter.jar', palette, snapshot)).toContain(fg('fileName', 'starter.jar'));
    // Without the index the same names stay unclassified.
    expect(colorizePlainLine('ant', palette)).not.toContain(fg('fileDirectory', 'ant'));
  });

  it('colors multi-column plain ls rows and keeps prose untouched', () => {
    const spans = directoryListingSpans('ant  api  starter.jar', snapshot);
    expect(spans.map((span) => span.role)).toEqual(['fileDirectory', 'fileDirectory', 'fileName']);
    expect(directoryListingSpans('this is fine', snapshot)).toEqual([]);
    expect(directoryListingSpans('unknown-word', snapshot)).toEqual([]);
    expect(directoryListingSpans('[14:12:01] ls', snapshot)).toEqual([]);
  });

  it('paints ls -R directory headers', () => {
    expect(directoryListingSpans('./ant:', snapshot)).toEqual([{ start: 0, end: 5, role: 'fileDirectory' }]);
    expect(directoryListingSpans('/var/log:', snapshot)).toEqual([{ start: 0, end: 8, role: 'fileDirectory' }]);
    expect(directoryListingSpans('ant:', snapshot)).toEqual([{ start: 0, end: 3, role: 'fileDirectory' }]);
    expect(directoryListingSpans('Note:', snapshot)).toEqual([]);
  });

  it('honors ls -F type markers over index guesses', () => {
    const spans = directoryListingSpans('ant/  root.sh*  current@', snapshot);
    expect(spans.map((span) => span.role)).toEqual(['fileDirectory', 'fileExecutable', 'fileSymlink']);
  });

  it('never repaints server-colored names', () => {
    const input = '\x1b[01;34mant\x1b[0m';
    expect(colorizePlainLine(input, palette, snapshot)).toBe(input);
  });

  it('upgrades generic path spans when the name is a known entry', () => {
    const text = './ant';
    const spans = upgradeSpansWithDirectory(text, genericSyntaxSpans(text), snapshot);
    // './ant' is a relative path, not a bare entry name: it keeps the path role.
    expect(spans.find((span) => text.slice(span.start, span.end) === './ant')?.role).toBe('path');
    const link = buildSnapshot('/u8chome', [entry('logs', { isDir: true })]);
    const upgraded = upgradeSpansWithDirectory('logs', [{ start: 0, end: 4, role: 'path' }], link);
    expect(upgraded[0].role).toBe('fileDirectory');
    // A command word that happens to be a filename keeps its command color.
    const cmd = buildSnapshot('/u8chome', [entry('deploy')]);
    const kept = upgradeSpansWithDirectory('deploy', [{ start: 0, end: 6, role: 'command' }], cmd);
    expect(kept[0].role).toBe('command');
  });

  it('streams colored listings using the live snapshot', () => {
    const stream = new SemanticTerminalStream(() => true, () => palette, () => snapshot);
    const out = new TextDecoder().decode(stream.push(new TextEncoder().encode('[14:12:01] ant\n')));
    expect(out).toContain(fg('fileDirectory', 'ant'));
  });

  it('decorates visible plain rows with directory colors and refreshes on new listings', async () => {
    const terminal = new Terminal({ allowProposedApi: true, cols: 80, rows: 3 });
    await new Promise<void>((resolve) => terminal.write('ant\r\nstarter.jar', resolve));
    const colors: (string | undefined)[] = [];
    const original = terminal.registerDecoration.bind(terminal);
    terminal.registerDecoration = (options) => {
      const decoration = original(options);
      if (decoration) colors.push(options.foregroundColor);
      return decoration;
    };
    let current = buildSnapshot('/u8chome', [entry('ant')]);
    const decorator = new TerminalBufferDecorator(terminal, () => true, () => palette, () => current);
    decorator.update();
    expect(colors).not.toContain(palette.fileDirectory);
    current = snapshot;
    decorator.update();
    expect(colors).toContain(palette.fileDirectory);
    decorator.dispose();
    terminal.dispose();
  });

  it('dedupes unchanged listings and bumps the version on real changes', () => {
    const index = new TerminalDirectoryIndex();
    index.set('s1', '/u8chome', entries);
    const version = index.version;
    index.set('s1', '/u8chome', entries.slice());
    expect(index.version).toBe(version);
    index.set('s1', '/u8chome', [...entries, entry('new-dir', { isDir: true })]);
    expect(index.version).toBe(version + 1);
    expect(index.get('s1')?.names.get('new-dir')).toBe('fileDirectory');
    index.remove('s1');
    expect(index.get('s1')).toBeUndefined();
    expect(index.version).toBe(version + 2);
  });
});
