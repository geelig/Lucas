import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { ArrowDown, ArrowUp, CircleAlert, LoaderCircle, RotateCcw, Search, X } from 'lucide-react';
import type { Preferences, Session, ThemeName } from '../types';
import { backend, onTerminalData } from '../backend';
import { decodeBase64, encodeBase64 } from '../utils';
import { IconButton } from './UI';
import { LineTimestamp } from '../terminalStream';
import { createZmodemHandler } from '../zmodem';

export interface TerminalHandle { focus: () => void; search: () => void; fit: () => void }

const terminalThemes: Record<ThemeName, { background: string; foreground: string; cursor: string; selectionBackground: string }> = {
  midnight: { background: '#0c111e', foreground: '#d6deed', cursor: '#65e6cb', selectionBackground: '#43527880' },
  graphite: { background: '#14161b', foreground: '#d9dde5', cursor: '#65e6cb', selectionBackground: '#50556380' },
  daylight: { background: '#f8faff', foreground: '#263249', cursor: '#087f6b', selectionBackground: '#b7c8ef80' },
};

const windtermTheme = {
  background: '#1c1c1c', foreground: '#f8f8f2', cursor: '#f8f8f2', cursorAccent: '#1c1c1c', selectionBackground: '#36368d',
  black: '#333333', red: '#c4265e', green: '#86b42b', yellow: '#d0a500', blue: '#3465a4', magenta: '#8c6bc8', cyan: '#56adbc', white: '#e3e3dd',
  brightBlack: '#666666', brightRed: '#f92672', brightGreen: '#a6e22e', brightYellow: '#e6db74', brightBlue: '#819aff', brightMagenta: '#ae81ff', brightCyan: '#66d9ef', brightWhite: '#f8f8f2',
};
const paletteFor = (preferences: Preferences) => preferences.terminalPalette === 'windterm' ? windtermTheme : terminalThemes[preferences.theme];

interface Props { session: Session; preferences: Preferences; active: boolean; onActivate: () => void; onReconnect: () => void }

export const TerminalView = forwardRef<TerminalHandle, Props>(function TerminalView({ session, preferences, active, onActivate, onReconnect }, ref) {
  const host = useRef<HTMLDivElement>(null);
  const terminal = useRef<Terminal | undefined>(undefined);
  const fitAddon = useRef<FitAddon | undefined>(undefined);
  const searchAddon = useRef<SearchAddon | undefined>(undefined);
  const preferencesRef = useRef(preferences);
  preferencesRef.current = preferences;
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [zmodemNote, setZmodemNote] = useState('');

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
      macOptionIsMeta: true, theme: paletteFor(preferences),
    });
    const fit = new FitAddon();
    const search = new SearchAddon();
    term.loadAddon(fit); term.loadAddon(search); term.open(host.current);
    terminal.current = term; fitAddon.current = fit; searchAddon.current = search;
    const frame = requestAnimationFrame(() => { fit.fit(); if (active) term.focus(); });
    const dataDisposable = term.onData((data) => { void backend.write(session.id, data).catch(() => undefined); });
    const resizeDisposable = term.onResize(({ cols, rows }) => { void backend.resize(session.id, cols, rows).catch(() => undefined); });
    const timestamps = new LineTimestamp(() => preferencesRef.current.showTimestamps);
    const zmodem = createZmodemHandler({
      enabled: true,
      send: (data) => { void backend.writeBinary(session.id, encodeBase64(data)).catch((reason) => setZmodemNote(`传输失败：${String(reason)}`)); },
      save: async (file) => {
        const saved = await backend.saveBinaryFile(file.name, encodeBase64(file.data));
        if (saved) setZmodemNote(`已保存到 ${saved}`);
      },
      onOutput: (data) => term.write(timestamps.apply(data)),
      onProgress: (progress) => setZmodemNote(`${progress.phase === 'saved' ? '已接收' : '正在接收'} ${progress.fileName}${progress.percent === undefined ? '' : ` · ${progress.percent}%`}`),
      onError: (error) => setZmodemNote(`ZMODEM：${error.message}`),
    });
    const selectionDisposable = term.onSelectionChange(() => {
      if (preferencesRef.current.selectCopy && term.hasSelection()) void navigator.clipboard.writeText(term.getSelection()).catch(() => undefined);
    });
    const offData = onTerminalData((id, base64) => {
      if (id !== session.id) return;
      try {
        const bytes = decodeBase64(base64);
        if (preferencesRef.current.zmodemEnabled && zmodem.consume(bytes)) return;
        term.write(timestamps.apply(bytes));
      } catch { term.write('\r\n[终端数据无法解码]\r\n'); }
    });
    const observer = new ResizeObserver(() => requestAnimationFrame(() => fit.fit()));
    observer.observe(host.current);
    return () => {
      cancelAnimationFrame(frame); observer.disconnect(); offData?.(); zmodem.dispose(); dataDisposable.dispose(); resizeDisposable.dispose(); selectionDisposable.dispose(); term.dispose();
      terminal.current = undefined;
    };
  }, [session.id]);

  useEffect(() => {
    if (!terminal.current) return;
    terminal.current.options.fontFamily = preferences.fontFamily;
    terminal.current.options.fontSize = preferences.fontSize;
    terminal.current.options.theme = paletteFor(preferences);
    requestAnimationFrame(() => fitAddon.current?.fit());
  }, [preferences.fontFamily, preferences.fontSize, preferences.theme, preferences.terminalPalette]);
  useEffect(() => { if (active) requestAnimationFrame(() => { fitAddon.current?.fit(); terminal.current?.focus(); }); }, [active]);

  const find = (backwards = false) => {
    if (!query) return;
    const options = { caseSensitive, decorations: { matchOverviewRuler: '#a78bfa', activeMatchColorOverviewRuler: '#52dbc1' } };
    if (backwards) searchAddon.current?.findPrevious(query, options); else searchAddon.current?.findNext(query, options);
  };

  return <div className={`terminal-view ${active ? 'active' : ''}`} onMouseDown={onActivate} onContextMenu={(event) => {
    if (!preferencesRef.current.rightClickPaste || !terminal.current) return;
    event.preventDefault(); event.stopPropagation();
    void navigator.clipboard.readText().then((value) => { if (value) terminal.current?.paste(value); }).catch(() => undefined);
  }}>
    <div className="terminal-host" ref={host} />
    {zmodemNote && <button className="zmodem-status" onClick={() => setZmodemNote('')}>{zmodemNote}<X size={13} /></button>}
    {searchOpen && <div className="terminal-search" onMouseDown={(event) => event.stopPropagation()}>
      <Search size={15} /><input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); find(event.shiftKey); } if (event.key === 'Escape') setSearchOpen(false); }} placeholder="在终端中查找" />
      <button className={caseSensitive ? 'selected' : ''} onClick={() => setCaseSensitive(!caseSensitive)} title="区分大小写">Aa</button>
      <IconButton label="上一个匹配项" onClick={() => find(true)}><ArrowUp size={15} /></IconButton><IconButton label="下一个匹配项" onClick={() => find()}><ArrowDown size={15} /></IconButton><IconButton label="关闭搜索" onClick={() => setSearchOpen(false)}><X size={15} /></IconButton>
    </div>}
    {session.state === 'connecting' && <div className="terminal-state"><LoaderCircle className="spin" size={25} /><strong>正在建立连接</strong><span>{session.message || '正在协商安全会话…'}</span></div>}
    {['error', 'disconnected', 'closed'].includes(session.state) && <div className="terminal-state ended"><CircleAlert size={25} /><strong>{session.state === 'closed' ? '会话已关闭' : '连接已中断'}</strong><span>{session.message || '终端会话已停止。'}</span><button className="button secondary" onClick={onReconnect}><RotateCcw size={14} />重新连接</button></div>}
  </div>;
});
