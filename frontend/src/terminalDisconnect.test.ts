import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8');
const view = read('./components/TerminalView.tsx');
const styles = read('./styles.css');

describe('disconnected terminal keeps history readable', () => {
  it('replaces the full-screen dimming veil with a compact floating card', () => {
    expect(view).not.toContain('terminal-state ended');
    expect(view).toContain('className="terminal-disconnected"');
    expect(styles).not.toContain('.terminal-state.ended');
  });

  it('never dims the scrollback: the card is a bottom pill, not an inset overlay', () => {
    const card = styles.match(/\.terminal-disconnected \{([^}]*)\}/)?.[1] ?? '';
    expect(card).toContain('position: absolute');
    expect(card).toContain('bottom: 16px');
    expect(card).not.toContain('inset: 0');
    expect(card).not.toContain('color-mix');
    expect(card).toContain('border-radius: 12px');
    expect(card).toContain('background: var(--surface-2)');
  });

  it('keeps the closed/interrupted message and the reconnect action', () => {
    expect(view).toContain("session.state === 'closed' ? '会话已关闭' : '连接已中断'");
    const card = view.slice(view.indexOf('terminal-disconnected'));
    expect(card).toContain('onClick={onReconnect}');
    expect(card).toContain('重新连接');
  });

  it('leaves the connecting overlay untouched', () => {
    expect(view).toContain("session.state === 'connecting' && <div className=\"terminal-state\">");
  });
});
