import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { ArrowDown, ArrowUp, CircleAlert, LoaderCircle, RotateCcw, Search, X } from 'lucide-react';
import type { Preferences, Session, ThemeName } from '../types';
import { backend, onTerminalData } from '../backend';
import { decodeBase64 } from '../utils';
import { IconButton } from './UI';

export interface TerminalHandle { focus: () => void; search: () => void; fit: () => void }

const terminalThemes: Record<ThemeName, { background: string; foreground: string; cursor: string; selectionBackground: string }> = {
  midnight: { background: '#0c111e', foreground: '#d6deed', cursor: '#65e6cb', selectionBackground: '#43527880' },
  graphite: { background: '#14161b', foreground: '#d9dde5', cursor: '#65e6cb', selectionBackground: '#50556380' },
  daylight: { background: '#f8faff', foreground: '#263249', cursor: '#087f6b', selectionBackground: '#b7c8ef80' },
};

interface Props { session: Session; preferences: Preferences; active: boolean; onActivate: () => void; onReconnect: () => void }

export const TerminalView = forwardRef<TerminalHandle, Props>(function TerminalView({ session, preferences, active, onActivate, onReconnect }, ref) {
  const host = useRef<HTMLDivElement>(null);
  const terminal = useRef<Terminal | undefined>(undefined);
  const fitAddon = useRef<FitAddon | undefined>(undefined);
  const searchAddon = useRef<SearchAddon | undefined>(undefined);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);

  useImperativeHandle(ref, () => ({
    focus: () => terminal.current?.focus(),
    search: () => setSearchOpen(true),
    fit: () => fitAddon.current?.fit(),
  }));

  useEffect(() => {
    if (!host.current) return;
    const term = new Terminal({
      allowProposedApi: true, cursorBlink: true, cursorStyle: 'bar', scrollback: 10000,
      fontFamily: preferences.fontFamily, fontSize: preferences.fontSize, lineHeight: 1.25,
      macOptionIsMeta: true, theme: terminalThemes[preferences.theme],
    });
    const fit = new FitAddon();
    const search = new SearchAddon();
    term.loadAddon(fit); term.loadAddon(search); term.open(host.current);
    terminal.current = term; fitAddon.current = fit; searchAddon.current = search;
    const frame = requestAnimationFrame(() => { fit.fit(); if (active) term.focus(); });
    const dataDisposable = term.onData((data) => { void backend.write(session.id, data).catch(() => undefined); });
    const resizeDisposable = term.onResize(({ cols, rows }) => { void backend.resize(session.id, cols, rows).catch(() => undefined); });
    const offData = onTerminalData((id, base64) => {
      if (id !== session.id) return;
      try { term.write(decodeBase64(base64)); } catch { term.write('\r\n[Invalid terminal data]\r\n'); }
    });
    const observer = new ResizeObserver(() => requestAnimationFrame(() => fit.fit()));
    observer.observe(host.current);
    return () => {
      cancelAnimationFrame(frame); observer.disconnect(); offData?.(); dataDisposable.dispose(); resizeDisposable.dispose(); term.dispose();
      terminal.current = undefined;
    };
  }, [session.id]);

  useEffect(() => {
    if (!terminal.current) return;
    terminal.current.options.fontFamily = preferences.fontFamily;
    terminal.current.options.fontSize = preferences.fontSize;
    terminal.current.options.theme = terminalThemes[preferences.theme];
    requestAnimationFrame(() => fitAddon.current?.fit());
  }, [preferences.fontFamily, preferences.fontSize, preferences.theme]);
  useEffect(() => { if (active) requestAnimationFrame(() => { fitAddon.current?.fit(); terminal.current?.focus(); }); }, [active]);

  const find = (backwards = false) => {
    if (!query) return;
    const options = { caseSensitive, decorations: { matchOverviewRuler: '#a78bfa', activeMatchColorOverviewRuler: '#52dbc1' } };
    if (backwards) searchAddon.current?.findPrevious(query, options); else searchAddon.current?.findNext(query, options);
  };

  return <div className={`terminal-view ${active ? 'active' : ''}`} onMouseDown={onActivate}>
    <div className="terminal-host" ref={host} />
    {searchOpen && <div className="terminal-search" onMouseDown={(event) => event.stopPropagation()}>
      <Search size={15} /><input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); find(event.shiftKey); } if (event.key === 'Escape') setSearchOpen(false); }} placeholder="在终端中查找" />
      <button className={caseSensitive ? 'selected' : ''} onClick={() => setCaseSensitive(!caseSensitive)} title="区分大小写">Aa</button>
      <IconButton label="上一个匹配项" onClick={() => find(true)}><ArrowUp size={15} /></IconButton><IconButton label="下一个匹配项" onClick={() => find()}><ArrowDown size={15} /></IconButton><IconButton label="关闭搜索" onClick={() => setSearchOpen(false)}><X size={15} /></IconButton>
    </div>}
    {session.state === 'connecting' && <div className="terminal-state"><LoaderCircle className="spin" size={25} /><strong>正在建立连接</strong><span>{session.message || '正在协商安全会话…'}</span></div>}
    {['error', 'disconnected', 'closed'].includes(session.state) && <div className="terminal-state ended"><CircleAlert size={25} /><strong>{session.state === 'closed' ? '会话已关闭' : '连接已中断'}</strong><span>{session.message || '终端会话已停止。'}</span><button className="button secondary" onClick={onReconnect}><RotateCcw size={14} />重新连接</button></div>}
  </div>;
});
