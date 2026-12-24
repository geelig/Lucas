import { describe, expect, it } from 'vitest';
import { Terminal } from '@xterm/xterm';
import { colorizePlainLine, completionSpans, fileColorRole, SemanticTerminalStream } from './terminalSemantic';
import { colorForRole, load, type CustomAppearance } from './appearance';

const bytes = (value: string) => new TextEncoder().encode(value);
const palette = load();
const rgb = (role: keyof CustomAppearance) => {
  const hex = colorForRole(role, palette);
  return [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16)).join(';');
};
const fg = (role: keyof CustomAppearance, value: string) => '\x1b[38;2;' + rgb(role) + 'm' + value;
const renewMatches = (result: string) => result.match(new RegExp('\x1b\\[38;2;' + rgb('owner') + 'mrenew', 'g'));

describe('semantic terminal colors', () => {
  it('uses the current explicit palette when an existing stream flushes pending text', () => {
    let palette = { ...load(), command: '#112233' };
    const stream = new SemanticTerminalStream(() => true, () => palette);
    expect(stream.push(bytes('git status'))).toEqual(new Uint8Array());
    palette = { ...palette, command: '#445566' };
    expect(new TextDecoder().decode(stream.flush())).toContain('\x1b[38;2;68;85;102mgit');
    expect(new TextDecoder().decode(stream.push(bytes('git log\n')))).toContain('\x1b[38;2;68;85;102mgit');
  });
  it('colors uncoloured ls permissions, owners, sizes, dates and names', () => {
    const result = colorizePlainLine('drwxrwxr-x 7 renew renew 46 1月  29 2021 test');
    expect(result).toContain(fg('permission', 'd'));
    expect(renewMatches(result)).toHaveLength(2);
    expect(result).toContain(fg('size', '46'));
    expect(result).toContain(fg('date', '1月'));
    expect(result).toContain(fg('dateDay', '29'));
    expect(result).toContain(fg('dateYear', '2021'));
    expect(result).toContain(fg('fileDirectory', 'test'));
  });

  it('keeps the server column padding so ll columns stay aligned', () => {
    const rows = [
      'drwxrwxr-x   7 renew  renew       46 1月  29  2021 cloud',
      '-rw-r--r--   1 root   root   1048576 11月  3 10:12 backup.tar.gz',
      '-rwxr-xr-x  12 tomcat tomcat    4096 7月  16  2024 server',
    ];
    const stripSgr = (value: string) => value.replace(/\x1b\[[0-9;]*m/g, '');
    const painted = rows.map((row) => stripSgr(colorizePlainLine(row)));
    // Coloring must not move a single character: every column keeps its
    // original cell position, exactly like the raw server output.
    expect(painted).toEqual(rows);
    const nameColumn = rows[0].indexOf('cloud');
    expect(painted[1].indexOf('backup.tar.gz')).toBe(nameColumn);
    expect(painted[2].indexOf('server')).toBe(nameColumn);
    // Sizes stay right-aligned on the same cell column.
    expect(painted[0].indexOf('46') + 2).toBe(painted[1].indexOf('1048576') + 7);
  });

  it('preserves padding even when the filename already carries server colors', () => {
    const input = '\x1b[0mdrwxrwxr-x   7 renew  renew       46 1月  29  2021 \x1b[01;34mcloud\x1b[0m';
    const result = colorizePlainLine(input).replace(/\x1b\[[0-9;]*m/g, '');
    expect(result).toBe('drwxrwxr-x   7 renew  renew       46 1月  29  2021 cloud');
  });

  it.each([
    ['drwxr-xr-x', 'projects', 'fileDirectory'],
    ['-rw-r--r--', 'backup.rar', 'fileArchive'],
    ['-rwxr-xr-x', 'server', 'fileExecutable'],
    ['lrwxrwxrwx', 'current', 'fileSymlink'],
    ['-rw-r--r--', 'README.md', 'fileDocument'],
    ['-rw-r--r--', 'main.ts', 'fileSource'],
    ['-rw-r--r--', 'photo.png', 'fileMedia'],
    ['-rw-r--r--', 'notes', 'fileName'],
  ] as const)('colors %s in raw semantic output', (permissions, name, role) => {
    expect(fileColorRole(permissions, name)).toBe(role);
    const result = colorizePlainLine(permissions + ' 1 renew renew 46 Jan 29 2021 ' + name);
    expect(result).toContain(fg(role, name) + '\x1b[0m');
  });

  it.each([
    { role: 'fileDocument', extensions: ['txt', 'md', 'pdf', 'doc', 'docx', 'xls', 'xlsx', 'csv', 'json', 'yaml', 'yml', 'xml', 'conf', 'log'] },
    { role: 'fileSource', extensions: ['sh', 'bash', 'zsh', 'py', 'go', 'js', 'ts', 'tsx', 'jsx', 'java', 'c', 'h', 'cpp', 'rs', 'sql'] },
    { role: 'fileMedia', extensions: ['png', 'jpg', 'jpeg', 'gif', 'svg', 'mp4', 'mov', 'mp3', 'wav'] },
  ] as const)('classifies every $role extension case-insensitively', ({ role, extensions }) => {
    for (const extension of extensions) {
      expect(fileColorRole('-rw-r--r--', 'sample.' + extension)).toBe(role);
      expect(fileColorRole('-rw-r--r--', 'sample.' + extension.toUpperCase())).toBe(role);
    }
  });

  it('uses link, directory, archive and executable priority before other extensions', () => {
    expect(fileColorRole('lrwxrwxrwx', 'directory.rar')).toBe('fileSymlink');
    expect(fileColorRole('drwxr-xr-x', 'archive.zip')).toBe('fileDirectory');
    expect(fileColorRole('-rwxr-xr-x', 'backup.RAR')).toBe('fileArchive');
    expect(fileColorRole('-rwxr-xr-x', 'README.md')).toBe('fileExecutable');
    expect(fileColorRole('-rwSr--r-T', 'notes')).toBe('fileName');
    expect(fileColorRole('-rw-r--r--', 'backup.tar.gz')).toBe('fileArchive');
  });

  it('colors prompts and preserves existing ANSI', () => {
    expect(colorizePlainLine('[renew@beifen ~]$ ')).toContain(fg('promptUser', 'renew'));
    const existing = '\x1b[31malready\x1b[0m';
    expect(colorizePlainLine(existing)).toBe(existing);
  });

  it('colors the uncoloured tail of a line that carries server colors', () => {
    const input = '\x1b[31mERROR\x1b[0m connection failed after 30 seconds';
    const result = colorizePlainLine(input);
    expect(result.startsWith('\x1b[31mERROR\x1b[0m')).toBe(true);
    expect(result).toContain(fg('error', 'failed'));
    expect(result).toContain(fg('number', '30'));
  });

  it('colors the uncoloured head before a server-colored run', () => {
    const input = 'git status --short \x1b[32mclean\x1b[0m';
    const result = colorizePlainLine(input);
    expect(result).toContain(fg('command', 'git'));
    expect(result).toContain(fg('option', '--short'));
    expect(result).toContain('\x1b[32mclean\x1b[0m');
  });

  it('keeps 256-color and truecolor server runs intact while coloring the rest', () => {
    const input = '\x1b[38;5;208morange\x1b[0m https://example.com and \x1b[38;2;10;20;3mtrue\x1b[0m';
    const result = colorizePlainLine(input);
    expect(result).toContain('\x1b[38;5;208morange\x1b[0m');
    expect(result).toContain('\x1b[38;2;10;20;3mtrue\x1b[0m');
    expect(result).toContain(fg('url', 'https://example.com'));
  });

  it('colors output after a background-colored run resets', () => {
    const input = '\x1b[41m banner \x1b[0m service OK on 192.168.1.2';
    const result = colorizePlainLine(input);
    expect(result).toContain('\x1b[41m banner \x1b[0m');
    expect(result).toContain(fg('success', 'OK'));
    expect(result).toContain(fg('info', '192.168.1.2'));
  });

  it('never rewrites a fully server-colored line', () => {
    const input = '\x1b[1;32mhost\x1b[0m:\x1b[1;34mpath\x1b[0m\x1b[31m!\x1b[0m';
    expect(colorizePlainLine(input)).toBe(input);
  });

  it('colors the whole ls row even when the filename already has ANSI colors', () => {
    const result = colorizePlainLine('\x1b[0mdrwxrwxr-x 7 renew renew 46 1月  29 2021 \x1b[01;34mtest\x1b[0m');
    expect(result).toContain(fg('permission', 'd'));
    expect(renewMatches(result)).toHaveLength(2);
    expect(result).toContain(fg('date', '1月'));
    expect(result).toContain(fg('dateDay', '29'));
    expect(result).toContain(fg('dateYear', '2021'));
    expect(result).not.toContain('\x1b[01;34m');
  });

  it('colors the actual SELinux permission suffix emitted by the server', () => {
    const result = colorizePlainLine('drwx------. 12 renew renew 4096 6月  26 11:13 \x1b[0m\x1b[38;5;27m.\x1b[0m');
    expect(result).toContain(fg('permission', 'd'));
    expect(renewMatches(result)).toHaveLength(2);
    expect(result).toContain(fg('size', '4096'));
    expect(result).toContain(fg('date', '6月'));
    expect(result).toContain(fg('dateDay', '26'));
    expect(result).toContain(fg('dateYear', '11:13'));
  });

  it('accepts numeric months from non-Chinese locales', () => {
    expect(colorizePlainLine('-rw-r--r-- 1 root root 394 11  10 2021 l.pub')).toContain(fg('permissionDash', '-'));
  });

  it('uses distinct read, write and execute permission colors from the active palette', () => {
    const result = colorizePlainLine('-rwxrwxr-x 1 root root 394 11  10 2021 l.pub');
    expect(result).toContain(fg('permissionRead', 'r'));
    expect(result).toContain(fg('permissionWrite', 'w'));
    expect(result).toContain(fg('permissionExecute', 'x'));
    expect(new Set([rgb('permissionRead'), rgb('permissionWrite'), rgb('permissionExecute')]).size).toBe(3);
  });

  it('does not mistake cursor-control-only remote output for colored output', () => {
    expect(colorizePlainLine('\x1b[Kdrwxrwxr-x 7 renew renew 46 1月  29 2021 test')).toContain(fg('permission', 'd'));
  });

  it('keeps clear-screen control sequences intact', () => {
    const clear = '\x1b[H\x1b[2J\x1b[3J';
    expect(colorizePlainLine(clear)).toBe(clear);
  });

  it('preserves carriage-return and erase controls during prompt redraws', () => {
    const input = '\r\x1b[K[renew@beifen ~]$ clear';
    expect(colorizePlainLine(input)).toBe(input);
  });

  it('colors CRLF listings without dropping their line endings', () => {
    const result = colorizePlainLine('-rw-rw-r-- 1 tomcat tomcat 107 Aug 5 2021 token\r');
    expect(result).toContain(fg('permissionRead', 'r'));
    expect(result).toContain(fg('owner', 'tomcat'));
    expect(result.endsWith('\r')).toBe(true);
  });

  it('handles lines split across packets', () => {
    const stream = new SemanticTerminalStream(() => true);
    expect(stream.push(bytes('drwxrwxr-x 7 renew'))).toEqual(new Uint8Array());
    expect(stream.push(bytes(' renew 46 1月  29 2021 test\n'))).not.toEqual(new Uint8Array());
  });

  it('lands pending text before new bytes when semantic colors are disabled', async () => {
    const terminal = new Terminal({ cols: 80, rows: 4 });
    let enabled = true;
    const stream = new SemanticTerminalStream(() => enabled);
    const write = (data: Uint8Array) => new Promise<void>((resolve) => terminal.write(data, resolve));
    try {
      expect(stream.push(bytes('git sta'))).toEqual(new Uint8Array());
      enabled = false;
      const output = stream.push(bytes('tus\r\n'));
      expect(new TextDecoder().decode(output)).toBe('git status\r\n');
      await write(output);
      expect(terminal.buffer.active.getLine(0)?.translateToString(true)).toBe('git status');
      expect(terminal.buffer.active.getLine(0)?.getCell(0)?.isFgDefault()).toBe(true);
      expect(stream.hasPending).toBe(false);
      expect(stream.flush()).toEqual(new Uint8Array());
    } finally { terminal.dispose(); }
  });

  it('flushes held ANSI bytes without adding colors after disabling semantic colors', () => {
    let enabled = true;
    const stream = new SemanticTerminalStream(() => enabled);
    const input = '\x1b[32mclean\x1b[0m git status';
    expect(stream.push(bytes(input))).toEqual(new Uint8Array());
    enabled = false;
    expect(stream.flush()).toEqual(bytes(input));
    expect(stream.hasPending).toBe(false);
  });

  it('keeps a UTF-8 character split across disabling and re-enabling intact in xterm', async () => {
    const terminal = new Terminal({ cols: 80, rows: 4 });
    let enabled = true;
    const stream = new SemanticTerminalStream(() => enabled);
    const character = bytes('中');
    const write = (data: Uint8Array) => new Promise<void>((resolve) => terminal.write(data, resolve));
    try {
      expect(stream.push(bytes('prefix '))).toEqual(new Uint8Array());
      expect(stream.push(character.subarray(0, 1))).toEqual(new Uint8Array());
      enabled = false;
      await write(stream.push(character.subarray(1, 2)));
      enabled = true;
      await write(stream.push(character.subarray(2)));
      await write(stream.push(bytes(' tail\r\n')));
      await write(stream.flush());
      expect(terminal.buffer.active.getLine(0)?.translateToString(true)).toBe('prefix 中 tail');
    } finally { terminal.dispose(); }
  });

  it('colors bash completion columns by file type and keeps the timestamp', () => {
    const line = '[13:56:44] adjtime          aliases.db       audit/           backup.tar.gz';
    const result = colorizePlainLine(line);
    expect(result).toContain(fg('historyTimestamp', '[13:56:44]'));
    expect(result).toContain(fg('fileDocument', 'aliases.db'));
    expect(result).toContain(fg('fileDirectory', 'audit/'));
    expect(result).toContain(fg('fileArchive', 'backup.tar.gz'));
    // Column padding is preserved byte-for-byte once colors are stripped.
    expect(result.replace(/\x1b\[[0-9;]*m/g, '')).toBe(line);
  });

  it.each([
    ['cron.d/', 'fileDirectory'],
    ['ld.so.conf.d/', 'fileDirectory'],
    ['current@', 'fileSymlink'],
    ['deploy.sh*', 'fileExecutable'],
    ['krb5.conf', 'fileDocument'],
    ['sudo-ldap.conf', 'fileDocument'],
    ['redis6179.conf', 'fileDocument'],
    ['jmeter.log', 'fileDocument'],
    ['backup.tgz', 'fileArchive'],
    ['favicon.png', 'fileMedia'],
    ['deploy.py', 'fileSource'],
    ['socket=', 'fileName'],
  ] as const)('classifies completion token %s as %s', (token, role) => {
    const line = token + '  other.conf';
    const spans = completionSpans(line);
    expect(spans[0]).toEqual({ start: 0, end: token.length, role });
    expect(colorizePlainLine(line)).toContain(fg(role, token));
  });

  it('colors a single trailing completion entry with a type marker or extension', () => {
    expect(colorizePlainLine('[13:56:44] yum.repos.d/')).toContain(fg('fileDirectory', 'yum.repos.d/'));
    expect(colorizePlainLine('request-key.conf')).toContain(fg('fileDocument', 'request-key.conf'));
  });

  it('keeps server-colored completion entries intact while coloring the rest', () => {
    const line = '\x1b[01;32mcrontab\x1b[0m          cron.d/          cron.daily/';
    const result = colorizePlainLine(line);
    expect(result).toContain('\x1b[01;32mcrontab\x1b[0m');
    expect(result).toContain(fg('fileDirectory', 'cron.d/'));
    expect(result).toContain(fg('fileDirectory', 'cron.daily/'));
    expect(result.replace(/\x1b\[[0-9;]*m/g, '')).toBe('crontab          cron.d/          cron.daily/');
  });

  it('does not treat prompts, questions, options or numeric tables as completion lists', () => {
    expect(completionSpans('[13:56:39] root@_app ~ # cd /etc/')).toEqual([]);
    expect(completionSpans('Display all 224 possibilities? (y or n)')).toEqual([]);
    expect(completionSpans('--help  --version  --verbose')).toEqual([]);
    expect(completionSpans('tmpfs  3.9G  0  3.9G  0%')).toEqual([]);
    expect(completionSpans('cat  /etc/passwd')).toEqual([]);
    expect(completionSpans('PID  TTY  TIME  CMD')).toEqual([]);
    expect(colorizePlainLine('cat  /etc/passwd')).toContain(fg('command', 'cat'));
  });

  it('streams completion lists with the same colors as whole-line rendering', () => {
    const stream = new SemanticTerminalStream(() => true);
    const out = new TextDecoder().decode(stream.push(bytes('[13:56:44] audit/  krb5.conf\n')));
    expect(out).toContain(fg('fileDirectory', 'audit/'));
    expect(out).toContain(fg('fileDocument', 'krb5.conf'));
  });
});
