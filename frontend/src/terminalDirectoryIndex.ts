import type { FileEntry } from './types';
import { fileColorRole, listingPattern, type FileColorRole } from './terminalSemantic';
import { shellPrompt, type SyntaxSpan } from './terminalSyntax';

/**
 * Real per-session directory metadata backing terminal colorization. Plain
 * ls prints bare names with no ANSI colors and no type markers, so heuristics
 * cannot tell a directory (ant, api, bin) from a regular file. The backend
 * listing for the session's cwd is authoritative: sharing it with the
 * terminal gives every name its true type color, like WindTerm does.
 */

export interface DirectoryIndexSnapshot {
  path: string;
  names: Map<string, FileColorRole>;
  /** path|signature of the listing this snapshot was built from. */
  key: string;
}

export function entryRole(entry: Pick<FileEntry, 'name' | 'isDir' | 'symlink' | 'permissions'>): FileColorRole {
  if (entry.symlink) return 'fileSymlink';
  if (entry.isDir) return 'fileDirectory';
  return fileColorRole(entry.permissions || '', entry.name);
}

export function signatureOf(entries: FileEntry[]): string {
  return entries.map((entry) => [entry.name, entry.isDir ? 1 : 0, entry.symlink ? 1 : 0, entry.permissions || ''].join('\u0000')).join('\u0001');
}

export function buildSnapshot(path: string, entries: FileEntry[]): DirectoryIndexSnapshot {
  const names = new Map<string, FileColorRole>();
  for (const entry of entries) {
    const role = entryRole(entry);
    const existing = names.get(entry.name);
    if (!existing || existing === 'fileName') names.set(entry.name, role);
  }
  return { path, names, key: path + '|' + signatureOf(entries) };
}

/** Latest cwd listing per session, fed by the shared directory poller. */
export class TerminalDirectoryIndex {
  private snapshots = new Map<string, DirectoryIndexSnapshot>();
  /** Bumped whenever any snapshot changes so decorations re-run once. */
  version = 0;

  set(sessionId: string, path: string, entries: FileEntry[]) {
    if (!path) return;
    const snapshot = buildSnapshot(path, entries);
    if (this.snapshots.get(sessionId)?.key === snapshot.key) return;
    this.snapshots.set(sessionId, snapshot);
    this.version += 1;
  }

  remove(sessionId: string) {
    if (this.snapshots.delete(sessionId)) this.version += 1;
  }

  get(sessionId: string): DirectoryIndexSnapshot | undefined {
    return this.snapshots.get(sessionId);
  }
}

export const terminalDirectoryIndex = new TerminalDirectoryIndex();

const tokenPattern = /^[\w.@+~,=-]+[*@=\/]?$/;

/** ls -F / completion markers carry their own type; strip before lookup. */
function markerRole(marker: string): FileColorRole | undefined {
  if (marker === '/') return 'fileDirectory';
  if (marker === '@') return 'fileSymlink';
  if (marker === '*') return 'fileExecutable';
  return undefined;
}

/** Directory header printed by ls -R ("./sub:" or "/path/to/dir:"). */
function headerSpan(core: string, prefix: number, snapshot: DirectoryIndexSnapshot): SyntaxSpan | undefined {
  if (!core.endsWith(':') || /\s/.test(core)) return undefined;
  const raw = core.slice(0, -1);
  if (!raw) return undefined;
  // ls -R only prints directory headers, so path-shaped cores are safe to
  // paint without validation; bare names must be a known directory.
  const pathShaped = raw === '.' || raw === '..' || raw.startsWith('./') || raw.startsWith('../') || raw.startsWith('/') || raw.startsWith('~/') || /^[\w.@~-]+(?:\/[\w.@~-]+)+$/.test(raw);
  if (!pathShaped && snapshot.names.get(raw) !== 'fileDirectory') return undefined;
  return { start: prefix, end: prefix + raw.length, role: 'fileDirectory' };
}

/**
 * Spans for a plain (uncolored) directory listing row, backed by real listing
 * metadata. Returns [] when the row is not a listing of the known directory,
 * so callers fall back to the heuristic completion/syntax pipelines.
 */
export function directoryListingSpans(text: string, snapshot: DirectoryIndexSnapshot | undefined): SyntaxSpan[] {
  if (!snapshot || !text.trim()) return [];
  if (shellPrompt(text)) return [];
  const prefix = text.match(/^(?:\[\d{2}:\d{2}:\d{2}\]\s+)?/)?.[0].length ?? 0;
  const core = text.slice(prefix).replace(/\s+$/, '');
  if (!core || listingPattern.test(core)) return [];
  const header = headerSpan(core, prefix, snapshot);
  if (header) return [header];
  const indent = core.match(/^\s*/)?.[0].length ?? 0;
  const body = core.slice(indent);
  if (!body) return [];
  const tokens = body.split(/ {2,}|\t+/);
  let matched = 0;
  const spans: SyntaxSpan[] = [];
  let cursor = prefix + indent;
  for (const token of tokens) {
    if (!tokenPattern.test(token)) return [];
    const start = text.indexOf(token, cursor);
    if (start < 0) return [];
    cursor = start + token.length;
    const marker = token.match(/[*@=\/]$/)?.[0];
    const bare = marker ? token.slice(0, -1) : token;
    const known = snapshot.names.get(bare);
    if (known) {
      matched += 1;
      spans.push({ start, end: start + token.length, role: marker ? markerRole(marker) ?? known : known });
      continue;
    }
    const guessed = marker ? markerRole(marker) ?? fileColorRole('', bare) : fileColorRole('', token);
    if (guessed !== 'fileName') { matched += 1; spans.push({ start, end: start + token.length, role: guessed }); }
  }
  // A single bare word must be a real entry; multi-token rows need at least
  // half the tokens recognized, otherwise prose keeps its normal coloring.
  const needed = tokens.length === 1 ? 1 : Math.ceil(tokens.length / 2);
  return matched >= needed ? spans : [];
}

/**
 * Upgrade generic syntax spans with authoritative file-type colors: a token
 * that names a real entry in the session's current directory wins over the
 * default fileName/path look. Server-colored cells are filtered separately.
 */
export function upgradeSpansWithDirectory(text: string, spans: SyntaxSpan[], snapshot: DirectoryIndexSnapshot | undefined): SyntaxSpan[] {
  if (!snapshot || !spans.length) return spans;
  let changed = false;
  const result = spans.map((span) => {
    if (span.role !== 'fileName' && span.role !== 'path') return span;
    const token = text.slice(span.start, span.end);
    const known = snapshot.names.get(token);
    if (!known || known === span.role) return span;
    changed = true;
    return { ...span, role: known };
  });
  return changed ? result : spans;
}
