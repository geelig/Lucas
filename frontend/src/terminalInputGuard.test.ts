import { describe, expect, it } from 'vitest';
import { findHighRiskCommand, isMultiLinePaste, TerminalInputTracker, unbracketTerminalPaste } from './terminalInputGuard';

describe('terminal input safety', () => {
  it('inspects the text inside native bracketed paste packets', () => {
    const input = unbracketTerminalPaste('\x1b[200~sudo rm -rf /tmp/example\r\x1b[201~');
    expect(input).toBe('sudo rm -rf /tmp/example\r');
    expect(findHighRiskCommand(input)).toContain('rm');
    expect(isMultiLinePaste(input)).toBe(true);
    expect(unbracketTerminalPaste('printf hello')).toBe('printf hello');
    expect(unbracketTerminalPaste('\x1b[200~incomplete')).toBe('\x1b[200~incomplete');
  });

  it('blocks dangerous commands, including chained and sudo forms', () => {
    expect(findHighRiskCommand('rm -rf /tmp/example')).toContain('rm');
    expect(findHighRiskCommand('cd / && sudo mv a b')).toContain('mv');
    expect(findHighRiskCommand('echo rm && ls')).toBeUndefined();
    expect(findHighRiskCommand('echo ok | rm -rf /tmp/example')).toContain('rm');
    expect(findHighRiskCommand('sudo -E -u root /bin/rm -rf /tmp/example')).toContain('rm');
    expect(findHighRiskCommand('sudo --user=root -- /usr/bin/mv a b')).toContain('mv');
    expect(findHighRiskCommand('echo "$(sudo -u root /bin/rm -rf /tmp/example)"')).toContain('rm');
    expect(findHighRiskCommand("echo '$(rm -rf /tmp/example)'")).toBeUndefined();

    const tracker = new TerminalInputTracker();
    tracker.consume('x');
    tracker.consume('\x1b[H');
    tracker.consume('rm -rf /tmp/');
    expect(tracker.value).toBe('rm -rf /tmp/x');
    expect(findHighRiskCommand(tracker.value)).toContain('rm');
    tracker.reset();
    tracker.consume('rm -rf /tmp/example');
    tracker.consume('\x15');
    tracker.consume('ls');
    expect(tracker.value).toBe('ls');
    expect(findHighRiskCommand(tracker.value)).toBeUndefined();

    const combined = new TerminalInputTracker();
    const completed = combined.consume('x\x1b[Hrm -rf /tmp/\r');
    expect(completed).toEqual(['rm -rf /tmp/x']);
    expect(completed.map((line) => findHighRiskCommand(line)).find(Boolean)).toContain('rm');

    const emoji = new TerminalInputTracker();
    emoji.consume('😀x');
    emoji.consume('\x1b[H\x1b[C');
    emoji.consume('!');
    expect(emoji.value).toBe('😀!x');
    emoji.reset();
    emoji.consume('😀x\x1b[H\x1b[3~');
    expect(emoji.value).toBe('x');
  });

  it('distinguishes Enter from a multiline paste', () => {
    expect(isMultiLinePaste('\r')).toBe(false);
    expect(isMultiLinePaste('printf one\nprintf two\n')).toBe(true);
  });

  it('includes destructive defaults and supports editable command prefixes', () => {
    expect(findHighRiskCommand('sudo fdisk /dev/sda')).toContain('fdisk');
    expect(findHighRiskCommand('kill -9 123')).toContain('kill -9');
    const custom = 'docker rm\nsystemctl stop\n# a comment\n';
    expect(findHighRiskCommand('sudo docker rm container', custom)).toContain('docker rm');
    expect(findHighRiskCommand('ls && systemctl stop nginx', custom)).toContain('systemctl stop');
    expect(findHighRiskCommand('echo docker rm', custom)).toBeUndefined();
    expect(findHighRiskCommand('docker rm container')).toBeUndefined();
  });

  it('allows the rule list to be emptied without blocking everything', () => {
    expect(findHighRiskCommand('rm -rf /tmp/example', '')).toBeUndefined();
  });
});
