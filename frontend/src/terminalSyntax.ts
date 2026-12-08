import { colorForRole, load, type CustomAppearance } from './appearance';

export interface SyntaxSpan { start: number; end: number; role: keyof CustomAppearance }

export function shellPrompt(text: string): { spans: SyntaxSpan[]; end: number } | undefined {
  const match = text.match(/^((?:\[\d{2}:\d{2}:\d{2}\][ \t]+)?[ \t]*)(\[?)([\w.-]+)@([\w.-]+)((?::(?:~|\/|\.)[^\s\]$#%]*|[ \t]+[^\s\]$#%]+)?[ \t]*)(\]?)([$#%])(?:[ \t]+|$)/);
  if (!match) return undefined;
  if (Boolean(match[2]) !== Boolean(match[6])) return undefined;
  const userStart = match[1].length + match[2].length;
  const hostStart = userStart + match[3].length + 1;
  const pathStart = hostStart + match[4].length;
  return {
    end: match[0].length,
    spans: [
      { start: userStart, end: userStart + match[3].length, role: 'promptUser' },
      { start: hostStart, end: pathStart, role: 'promptHost' },
      { start: pathStart, end: pathStart + match[5].length + match[6].length + match[7].length, role: 'promptPath' },
    ],
  };
}

export const commands = new Set([
  'sudo', 'git', 'docker', 'docker-compose', 'podman', 'kubectl', 'helm', 'systemctl', 'service', 'journalctl',
  'ls', 'll', 'la', 'cd', 'pwd', 'cat', 'less', 'more', 'head', 'tail', 'grep', 'egrep', 'fgrep', 'find',
  'ps', 'top', 'htop', 'free', 'df', 'du', 'mount', 'umount', 'uname', 'whoami', 'id', 'ssh', 'scp', 'sftp',
  'curl', 'wget', 'ping', 'traceroute', 'ip', 'ifconfig', 'netstat', 'ss', 'nc', 'telnet', 'chmod', 'chown',
  'chgrp', 'mkdir', 'touch', 'cp', 'mv', 'rm', 'rmdir', 'ln', 'tar', 'unzip', 'zip', 'gzip', 'gunzip',
  'xz', 'vim', 'vi', 'nano', 'sed', 'awk', 'cut', 'sort', 'uniq', 'wc', 'xargs', 'echo', 'printf',
  'export', 'set', 'unset', 'source', 'bash', 'sh', 'zsh', 'python', 'python3', 'node', 'npm', 'npx',
  'yarn', 'pnpm', 'go', 'java', 'javac', 'mvn', 'gradle', 'make', 'cmake', 'gcc', 'g++', 'cargo',
  'rustc', 'pip', 'pip3', 'ansible', 'dmesg', 'firewall-cmd', 'iptables', 'nft', 'timedatectl',
  'hostnamectl', 'localectl', 'rpm', 'yum', 'dnf', 'apt', 'apt-get', 'dpkg', 'useradd', 'userdel',
  'usermod', 'groupadd', 'passwd', 'crontab', 'kill', 'killall', 'pkill', 'pgrep', 'jobs', 'bg',
  'fg', 'nohup', 'watch', 'history', 'clear', 'exit', 'logout',
]);

const errorPattern = /(?:\bERROR\b|\bFATAL\b|\bFAIL(?:ED|URE)?\b|错误|失败|无法|拒绝|异常|超时)/gi;
const warningPattern = /(?:\bWARN(?:ING)?\b|警告|注意|不建议|过期)/gi;
const successPattern = /(?:\bSUCCESS(?:FUL)?\b|\bOK\b|\bDONE\b|\bREADY\b|成功|完成|已连接|已就绪)/gi;
const infoPattern = /(?:\bINFO\b|\bNOTICE\b|信息|提示)/gi;
const debugPattern = /(?:\bDEBUG\b|\bTRACE\b|调试)/gi;

export function genericSyntaxSpans(text: string): SyntaxSpan[] {
  const prompt = shellPrompt(text);
  const spans: SyntaxSpan[] = prompt?.spans.slice() ?? [];
  const claimed: SyntaxSpan[] = spans.slice();
  const timestamp = text.match(/^\[\d{2}:\d{2}:\d{2}\]/);
  if (timestamp) claimed.push({ start: 0, end: timestamp[0].length, role: 'historyTimestamp' });
  const add = (start: number, end: number, role: SyntaxSpan['role'], priority = 0) => {
    if (end <= start) return;
    if (claimed.some((span) => start < span.end && end > span.start)) return;
    const span = { start, end, role };
    spans.push(span);
    if (priority >= 0) claimed.push(span);
  };
  const match = (pattern: RegExp, role: SyntaxSpan['role'], group = 0) => {
    for (const found of text.matchAll(pattern)) {
      const value = group ? found[group] : found[0];
      if (!value) continue;
      const offset = group ? found[0].indexOf(value) : 0;
      add((found.index ?? 0) + offset, (found.index ?? 0) + offset + value.length, role);
    }
  };

  // Whole-line conventions used by diff, logs and command output.
  if (/^\s*\+{1}(?!\+)/.test(text)) add(0, text.length, 'success');
  if (/^\s*-{1}(?!-)/.test(text)) add(0, text.length, 'error');
  if (/^\s*@@/.test(text)) add(0, text.length, 'info');
  match(/\bhttps?:\/\/[^\s'"<>]+/g, 'url');
  match(/"[^"\r\n]+"(?=\s*:)/g, 'property');
  match(/'[^'\r\n]+'(?=\s*:)/g, 'property');
  match(/"(?:\\.|[^"\\])*"/g, 'string');
  match(/'(?:\\.|[^'\\])*'/g, 'string');
  match(/\b(?:true|false|null|none|nil|undefined|yes|no|on|off)\b/gi, 'constant');
  match(/\b(?:if|then|else|elif|fi|for|while|until|do|done|case|esac|function|return|break|continue)\b/gi, 'keyword');
  // Shell comments: a # preceded by whitespace or line start, never a prompt sigil.
  match(/(?:(?<=\s)|^)#[^\r\n]*/g, 'comment');
  match(/\$\{[A-Za-z_][A-Za-z0-9_]*\}|\$[A-Za-z_][A-Za-z0-9_]*|\$[0-9@*#?$!]/g, 'variable');
  match(errorPattern, 'error');
  match(warningPattern, 'warning');
  match(successPattern, 'success');
  match(infoPattern, 'info');
  match(debugPattern, 'muted');

  const promptEnd = text.match(/[$#]\s+/);
  const commandStart = prompt?.end ?? (promptEnd ? (promptEnd.index ?? 0) + promptEnd[0].length
    : text.match(/^(?:\[\d{2}:\d{2}:\d{2}\]\s+)?\s*/)?.[0].length ?? 0);
  const firstWord = text.slice(commandStart).match(/^([A-Za-z0-9_.+/-]+)/);
  if (firstWord) {
    const value = firstWord[1].split('/').pop() || '';
    if (prompt || commands.has(value.toLowerCase())) {
      add(commandStart, commandStart + firstWord[1].length, 'command');
    }
  }
  for (const found of text.matchAll(/(?:\||&&|;|\bsudo)\s+([A-Za-z0-9_.+/-]+)/g)) {
    const value = found[1].split('/').pop() || '';
    if (!prompt && !commands.has(value.toLowerCase())) continue;
    const start = (found.index ?? 0) + found[0].lastIndexOf(found[1]);
    add(start, start + found[1].length, 'command');
  }
  match(/(?<![\w.])(?:--[A-Za-z][\w-]*(?:=[^\s]+)?|-[A-Za-z][A-Za-z0-9-]*)(?![\w.])/g, 'option');
  // Environment assignments (KEY=value) and shell operators get their own colors.
  match(/(?:(?<=\s)|^)[A-Za-z_][A-Za-z0-9_]*(?==(?!=))/g, 'property');
  match(/(?:\|\||&&|>>|[|;<>])/g, 'operator');
  match(/(?:~|\.{1,2})?\/(?:[\w.@%+:,=-]+\/)*[\w.@%+:,=-]*/g, 'path');
  match(/\b(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?\b/g, 'info');
  match(/\b\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?\b/g, 'muted');
  match(/\b\d{2}:\d{2}:\d{2}(?:\.\d+)?\b/g, 'muted');
  match(/(?<![\w./+-])\d+(?:\.\d+)?(?:%|[KMGT]?B|[kmgt]b)?(?![\w./:+-])/g, 'number');

  return spans.sort((a, b) => a.start - b.start || a.end - b.end);
}

/** Paint pre-computed spans onto text; shared by whole-line and segment coloring. */
export function paintSyntaxSpans(text: string, spans: SyntaxSpan[], appearance: CustomAppearance = load()): string {
  let output = '';
  let cursor = 0;
  for (const span of spans) {
    if (span.start < cursor || span.end <= span.start) continue;
    output += text.slice(cursor, span.start);
    const hex = colorForRole(span.role, appearance);
    const rgb = [1, 3, 5].map((index) => parseInt(hex.slice(index, index + 2), 16));
    output += `\x1b[38;2;${rgb[0]};${rgb[1]};${rgb[2]}m${text.slice(span.start, span.end)}\x1b[0m`;
    cursor = span.end;
  }
  return output + text.slice(cursor);
}

export function colorizeSyntaxText(text: string, appearance: CustomAppearance = load()): string {
  return paintSyntaxSpans(text, genericSyntaxSpans(text), appearance);
}
