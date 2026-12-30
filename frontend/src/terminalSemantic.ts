const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
import { colorForRole, load, type CustomAppearance } from './appearance';
import { commands, genericSyntaxSpans, paintSyntaxSpans, shellPrompt, type SyntaxSpan } from './terminalSyntax';
import { directoryListingSpans, upgradeSpansWithDirectory, type DirectoryIndexSnapshot } from './terminalDirectoryIndex';

const stripControls = (value: string) => value
  .replace(/\x1b\][^\x07]*(?:\x07|\x1b\\)/g, '')
  .replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]/g, '')
  .replace(/\x1b[()][0-2]/g, '');
// GNU ls may append SELinux '.', ACL '+', or extended-attribute '@'.
export const listingPattern = /^(\s*)([bcdlps-][rwxstST-]{9}[.@+]?)\s+(\d+)\s+(\S+)\s+(\S+)\s+(\d+)\s+((?:\d{1,2}月|\d{1,2}|[A-Za-z]{3}))\s+(\d{1,2})\s+(\d{4}|\d{1,2}:\d{2})\s+(.+)$/;

export type FileColorRole = 'fileName' | 'fileDirectory' | 'fileArchive' | 'fileExecutable' | 'fileSymlink' | 'fileDocument' | 'fileSource' | 'fileMedia';

const archivePattern = /\.(?:tar(?:\.(?:gz|bz2|xz|zst))?|tgz|zip|rar|7z|gz|bz2|xz|zst|dmg|pkg|iso)$/i;
const documentExtensions = new Set(['txt', 'md', 'pdf', 'doc', 'docx', 'xls', 'xlsx', 'csv', 'json', 'yaml', 'yml', 'xml', 'conf', 'cfg', 'ini', 'properties', 'pem', 'key', 'crt', 'bak', 'db', 'log']);
const sourceExtensions = new Set(['sh', 'bash', 'zsh', 'py', 'go', 'js', 'ts', 'tsx', 'jsx', 'java', 'c', 'h', 'cpp', 'rs', 'sql']);
const mediaExtensions = new Set(['png', 'jpg', 'jpeg', 'gif', 'svg', 'mp4', 'mov', 'mp3', 'wav']);

/** Classify every listing filename with the same priority in both renderers. */
export function fileColorRole(permissions: string, name: string): FileColorRole {
  if (permissions.startsWith('l')) return 'fileSymlink';
  if (permissions.startsWith('d')) return 'fileDirectory';
  const cleanName = name.trimEnd();
  if (archivePattern.test(cleanName)) return 'fileArchive';
  // Lowercase s/t also carry execute permission; uppercase S/T do not.
  if (/[xst]/.test(permissions.slice(1, 10))) return 'fileExecutable';
  const extension = cleanName.match(/\.([^.]+)$/)?.[1].toLowerCase();
  if (extension && documentExtensions.has(extension)) return 'fileDocument';
  if (extension && sourceExtensions.has(extension)) return 'fileSource';
  if (extension && mediaExtensions.has(extension)) return 'fileMedia';
  return 'fileName';
}

export function permissionRole(character: string, index: number): Parameters<typeof colorForRole>[0] {
  if (index === 0) return character === '-' ? 'permissionDash' : 'permission';
  if (index > 9 || character === '-') return 'permissionDash';
  if (character === 'r') return 'permissionRead';
  if (character === 'w') return 'permissionWrite';
  return 'permissionExecute';
}

// Shell completion lists (bash "Display all N possibilities?") print bare
// filenames in space-padded columns. Only strict filename tokens qualify so
// prose, help tables, df/ps style numeric tables and option rows keep their
// normal semantic coloring.
const completionTokenPattern = /^[\w.@+,~=\/-]+[*@=]?$/;
const completionNumericPattern = /^\d+(?:\.\d+)*(?:%|[KMGT]B?)?$/;

function completionRole(token: string): FileColorRole {
  if (token.endsWith('/')) return 'fileDirectory';
  if (token.endsWith('@')) return 'fileSymlink';
  if (token.endsWith('*')) return 'fileExecutable';
  return fileColorRole('', token.replace(/=$/, ''));
}

/** Filename spans for columnar completion lists; [] when the line is not one. */
export function completionSpans(text: string): SyntaxSpan[] {
  if (shellPrompt(text)) return [];
  const prefix = text.match(/^(?:\[\d{2}:\d{2}:\d{2}\]\s+)?/)?.[0].length ?? 0;
  const core = text.slice(prefix).replace(/\s+$/, '');
  if (!core || listingPattern.test(core)) return [];
  const indent = core.match(/^\s*/)?.[0].length ?? 0;
  const body = core.slice(indent);
  const tokens = body.split(/ {2,}|\t+/);
  // A lone token qualifies with an ls -F type marker, a path, or a recognized
  // file extension; bare words keep the default foreground either way.
  if (tokens.length < 2) {
    const token = tokens[0];
    const marker = /[\/@*=]$/.test(token);
    if (!marker && fileColorRole('', token) === 'fileName') return [];
    // Plain absolute paths keep the normal path color, not filename white.
    if (!marker && /^[\/~]/.test(token)) return [];
  }
  if (tokens.some((token) => !completionTokenPattern.test(token) || token.includes('://'))) return [];
  if (tokens.some((token) => completionNumericPattern.test(token))) return [];
  // Options never appear in completion lists; a dash-led token means this is
  // a command or help line and must keep normal command/option coloring.
  if (tokens.some((token) => token.startsWith('-'))) return [];
  // A known command followed by a path argument is a command line, not a list.
  if (commands.has(tokens[0].toLowerCase()) && tokens.some((token) => /^[\/~]/.test(token))) return [];
  // At least one token must look like a filename (extension, path or marker);
  // all-bare-word rows stay default white, which is the same visible result.
  if (!tokens.some((token) => /[.\/]/.test(token) || /[*@=]$/.test(token))) return [];
  const spans: SyntaxSpan[] = [];
  let cursor = prefix + indent;
  for (const token of tokens) {
    const start = text.indexOf(token, cursor);
    if (start < 0) return [];
    spans.push({ start, end: start + token.length, role: completionRole(token) });
    cursor = start + token.length;
  }
  return spans;
}

/** Keep the historical timestamp color on completion rows, like other output. */
function withTimestamp(text: string, spans: SyntaxSpan[]): SyntaxSpan[] {
  const timestamp = text.match(/^\[\d{2}:\d{2}:\d{2}\]/);
  if (!timestamp) return spans;
  return [{ start: 0, end: timestamp[0].length, role: 'historyTimestamp' }, ...spans];
}

/** Field spans over the original text; server padding between columns is kept intact. */
export function listingSpans(text: string): SyntaxSpan[] {
  const prefix = text.match(/^(?:\[\d{2}:\d{2}:\d{2}\]\s+)?/)?.[0].length ?? 0;
  const match = listingPattern.exec(text.slice(prefix));
  if (!match) return [];
  const spans: SyntaxSpan[] = [];
  let cursor = prefix + match[1].length;
  const permissions = match[2];
  [...permissions].forEach((character, index) => spans.push({ start: cursor + index, end: cursor + index + 1, role: permissionRole(character, index) }));
  cursor += permissions.length;
  const field = (value: string, role?: SyntaxSpan['role']) => {
    const start = text.indexOf(value, cursor);
    if (start < 0) return;
    if (role) spans.push({ start, end: start + value.length, role });
    cursor = start + value.length;
  };
  field(match[3]);
  field(match[4], 'owner');
  field(match[5], 'group');
  field(match[6], 'size');
  field(match[7], 'date');
  field(match[8], 'dateDay');
  field(match[9], 'dateYear');
  field(match[10], fileColorRole(match[2], match[10]));
  return spans;
}

interface SgrState { fg: boolean; bg: boolean; inverse: boolean }

/** Track whether the server selected an explicit foreground/background. */
function applySgr(params: string, state: SgrState): void {
  const codes = (params || '0').split(';').map((value) => parseInt(value || '0', 10));
  for (let index = 0; index < codes.length; index += 1) {
    const code = codes[index];
    if (code === 0) { state.fg = false; state.bg = false; state.inverse = false; }
    else if (code === 7) state.inverse = true;
    else if (code === 27) state.inverse = false;
    else if (code === 39) state.fg = false;
    else if (code === 49) state.bg = false;
    else if ((code >= 31 && code <= 36) || (code >= 90 && code <= 96)) state.fg = true;
    else if (code === 30 || code === 37 || code === 97) state.fg = false;
    else if (code === 38) {
      if (codes[index + 1] === 5) { state.fg = ![7, 15, 253, 255].includes(codes[index + 2]); index += 2; }
      else if (codes[index + 1] === 2) { state.fg = true; index += 4; }
    }
    else if ((code >= 40 && code <= 47) || (code >= 100 && code <= 107)) state.bg = true;
    else if (code === 48) { state.bg = true; index += codes[index + 1] === 5 ? 2 : codes[index + 1] === 2 ? 4 : 0; }
  }
}

interface MixedRun { source: string; text: string; start: number; keep: boolean }

/**
 * Color the uncoloured parts of a line that already carries server ANSI
 * colors. Server-colored runs stay byte-for-byte intact; default-colored
 * runs receive the same semantic spans as plain output.
 */
function colorizeMixedContent(content: string, plain: string, appearance: CustomAppearance, directory?: DirectoryIndexSnapshot): string | undefined {
  const runs: MixedRun[] = [];
  const state: SgrState = { fg: false, bg: false, inverse: false };
  let sourceCursor = 0;
  let textEnd = 0;
  let plainOffset = 0;
  let emitted = 0;
  const keepNow = () => state.fg || state.bg || state.inverse;
  for (const match of content.matchAll(/\x1b\[([0-9;]*)m/g)) {
    const text = content.slice(textEnd, match.index);
    if (text) {
      runs.push({ source: content.slice(sourceCursor, match.index), text, start: plainOffset, keep: keepNow() });
      plainOffset += text.length;
      sourceCursor = match.index;
      emitted = match.index;
    }
    applySgr(match[1], state);
    textEnd = (match.index ?? 0) + match[0].length;
  }
  const tail = content.slice(textEnd);
  if (tail) {
    runs.push({ source: content.slice(sourceCursor), text: tail, start: plainOffset, keep: keepNow() });
    emitted = content.length;
  }
  if (!runs.length) return content;
  if (runs.every((run) => !run.keep)) return undefined;
  if (runs.every((run) => run.keep)) return content;
  const directoryRow = directoryListingSpans(plain, directory);
  const completion = directoryRow.length ? [] : completionSpans(plain);
  const spans = directoryRow.length ? withTimestamp(plain, directoryRow)
    : completion.length ? withTimestamp(plain, completion)
    : upgradeSpansWithDirectory(plain, genericSyntaxSpans(plain), directory);
  let output = '';
  for (const run of runs) {
    if (run.keep) { output += run.source; continue; }
    const end = run.start + run.text.length;
    const local = spans
      .filter((span) => span.start >= run.start && span.end <= end)
      .map((span) => ({ start: span.start - run.start, end: span.end - run.start, role: span.role }));
    output += run.source.slice(0, run.source.length - run.text.length) + paintSyntaxSpans(run.text, local, appearance);
  }
  return output + content.slice(emitted);
}

export function colorizePlainLine(line: string, appearance: CustomAppearance = load(), directory?: DirectoryIndexSnapshot): string {
  if (!line) return line;
  // Binary floods (cat of a huge file) produce megabyte-long "lines"; running
  // the syntax regex pipeline on them freezes the UI. Pass them through raw.
  if (line.length > 4096) return line;
  // Never drop clear/home controls: `clear` depends on them.
  if (/\x1b\[(?:[23]?J|H|f)/.test(line)) return line;
  const original = line;
  const suffix = line.endsWith('\r') ? '\r' : '';
  const core = suffix ? line.slice(0, -1) : line;
  const prefix = core.match(/^(?:\r|\x1b\[[0-9;?]*[ -\/]*[@-~])*/)?.[0] ?? '';
  // Readline carriage-return redraws must stay byte-for-byte intact. The
  // visible command is still colored safely by the buffer decorator.
  if (prefix.includes('\r')) return original;
  const content = core.slice(prefix.length);
  // Cursor controls embedded in a redraw must never be discarded. Prefix
  // controls are retained and the visible content is colored independently.
  if (/\r|\x1b/.test(content.replace(/\x1b\[[0-9;]*m/g, ''))) return original;
  const plain = stripControls(content);
  // Preserve meaningful server-selected colors, but do not let reset/white
  // sequences suppress semantic command highlighting.
  const hasServerColor = /\x1b\[[0-9;]*(?:3[1-6]|9[0-6]|38;5;(?!7\b|15\b|253\b|255\b)\d+|38;2;\d|48;|4[0-7](?!\d)|10[0-7](?!\d))/.test(core);
  // Real directory metadata beats heuristics: plain ls rows get true type
  // colors for every name the cwd listing knows about.
  if (!hasServerColor) {
    const directoryRow = directoryListingSpans(plain, directory);
    if (directoryRow.length) {
      return prefix + paintSyntaxSpans(plain, withTimestamp(plain, directoryRow), appearance) + suffix;
    }
  }
  if (hasServerColor && !listingPattern.test(plain)) {
    // Parse the full core so leading SGR sequences keep their state; runs the
    // server left uncoloured fall through to normal semantic coloring below.
    const mixed = colorizeMixedContent(core, plain, appearance, directory);
    if (mixed !== undefined) return mixed + suffix;
  }
  line = plain;

  const listing = line.match(listingPattern);
  if (listing) {
    // Paint colors onto the original row so the server's column padding
    // (right-aligned sizes, padded owner/group names) keeps every column aligned.
    return prefix + paintSyntaxSpans(line, listingSpans(line), appearance) + suffix;
  }

  const completion = completionSpans(line);
  if (completion.length) {
    // Completion columns keep their original padding; only tokens are painted.
    return prefix + paintSyntaxSpans(line, withTimestamp(line, completion), appearance) + suffix;
  }

  const syntax = upgradeSpansWithDirectory(line, genericSyntaxSpans(line), directory);
  return prefix + paintSyntaxSpans(line, syntax, appearance) + suffix;
}

/** Streaming semantic colors for servers that emit plain, uncoloured text. */
export class SemanticTerminalStream {
  private pending?: Uint8Array;
  constructor(private readonly enabled: () => boolean, private readonly appearance: () => CustomAppearance = load, private readonly directory: () => DirectoryIndexSnapshot | undefined = () => undefined) {}

  push(data: Uint8Array): Uint8Array {
    let input = data;
    if (this.pending) {
      input = new Uint8Array(this.pending.length + data.length);
      input.set(this.pending);
      input.set(data, this.pending.length);
      this.pending = undefined;
    }
    if (!this.enabled() || !input.length) return input;
    const end = input.lastIndexOf(10) + 1;
    if (end < input.length) this.pending = input.subarray(end);
    if (end) return this.colorize(input.subarray(0, end));
    // A finished prompt must land immediately, including zsh's `%` sigil and
    // prompts trailed by erase/bracketed-paste escapes. Holding them for the
    // idle timer widened the window where keystroke echoes interleaved with
    // prompt redraw packets.
    const text = this.decode(input);
    if (text !== undefined && /[$#%]\s*$/.test(stripControls(text))) return this.flush();
    return new Uint8Array();
  }

  flush(): Uint8Array {
    const value = this.pending;
    this.pending = undefined;
    if (!value) return new Uint8Array();
    return this.enabled() ? this.colorize(value) : value;
  }

  get hasPending() { return this.pending !== undefined; }

  private decode(value: Uint8Array): string | undefined {
    // xterm can complete a UTF-8 sequence across writes; a replacement character cannot.
    try { return decoder.decode(value); } catch { return undefined; }
  }

  private colorize(value: Uint8Array): Uint8Array {
    const text = this.decode(value);
    if (text === undefined) return value;
    const appearance = this.appearance();
    const directory = this.directory();
    return encoder.encode(text.split('\n').map((line) => colorizePlainLine(line, appearance, directory)).join('\n'));
  }
}
