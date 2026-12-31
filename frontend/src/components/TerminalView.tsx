import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { ArrowDown, ArrowUp, CircleAlert, LoaderCircle, Power, RotateCcw, Search, X } from 'lucide-react';
import type { Preferences, Session } from '../types';
import { backend, onTerminalData } from '../backend';
import { decodeBase64, encodeBase64 } from '../utils';
import { IconButton } from './UI';
import { Modal } from './UI';
import { LineTimestamp } from '../terminalStream';
import { createZmodemHandler } from '../zmodem';
import { load, subscribe, terminalTheme } from '../appearance';
import { ClipboardGetText, ClipboardSetText } from '../../wailsjs/runtime/runtime';
import { findHighRiskCommand, isMultiLinePaste, TerminalInputTracker, unbracketTerminalPaste } from '../terminalInputGuard';
import { addHistory } from '../commandHistory';
import { SemanticTerminalStream } from '../terminalSemantic';
import { canFitTerminal, refreshTerminalMetrics, TerminalPtySizeSync, terminalPtyColumns } from '../terminalMetrics';
import { remainingPacketBytes } from '../terminalReplay';
import { TerminalBufferDecorator } from '../terminalBufferDecoration';
import { TerminalOutputFolding } from '../terminalFolding';
import { FullScreenGuard, oscColorResponse } from '../terminalScreen';
import { TerminalVimDecoration } from '../terminalVimDecoration';
import { updateTerminalRowGuides } from '../terminalRowGuides';
import { BlankLineCompactor } from '../terminalBlankLines';
import { installScrollbackPreserver } from '../terminalScrollback';
import { TerminalOutputFlow, type FlowFlags } from '../terminalFlow';
import { TerminalTimestampGutter, gutterVisible, timestampGutterPixels } from '../terminalGutter';
import { TransferToast, type TransferToastState } from './TransferToast';
import { terminalDirectoryIndex } from '../terminalDirectoryIndex';

export interface TerminalHandle { focus: () => void; search: () => void; fit: () => void; paste: () => void }

const appearanceFor = (preferences: Preferences) => load(preferences.theme, preferences.terminalPalette);
const themeFor = (preferences: Preferences) => terminalTheme(preferences.theme, preferences.terminalPalette);

interface Props { session: Session; preferences: Preferences; active: boolean; onActivate: () => void; onReconnect: (size: { cols: number; rows: number }) => void; onContextMenu?: (event: React.MouseEvent) => void }

export const TerminalView = forwardRef<TerminalHandle, Props>(function TerminalView({ session, preferences, active, onActivate, onReconnect, onContextMenu }, ref) {
  const host = useRef<HTMLDivElement>(null);
  const terminal = useRef<Terminal | undefined>(undefined);
  const fitAddon = useRef<FitAddon | undefined>(undefined);
  const syncSize = useRef<(() => void) | undefined>(undefined);
  const searchAddon = useRef<SearchAddon | undefined>(undefined);
  const foldingRef = useRef<TerminalOutputFolding | undefined>(undefined);
  const vimDecorationRef = useRef<TerminalVimDecoration | undefined>(undefined);
  const flowRef = useRef<TerminalOutputFlow | undefined>(undefined);
  const gutterRef = useRef<TerminalTimestampGutter | undefined>(undefined);
  const bufferDecoratorRef = useRef<TerminalBufferDecorator | undefined>(undefined);
  const preferencesRef = useRef(preferences);
  preferencesRef.current = preferences;
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [transferToast, setTransferToast] = useState<TransferToastState>();
  const setZmodemNote = (note: string) => setTransferToast(note ? { phase: 'error', fileName: '', message: note } : undefined);
  const [pendingPaste, setPendingPaste] = useState('');
  const [guardWarning, setGuardWarning] = useState('');
  const inputTracker = useRef(new TerminalInputTracker());

  const handleTerminalInput = (data: string, pasteConfirmed = false) => {
    const input = unbracketTerminalPaste(data);
    const bracketedPaste = input !== data;
    const rejectDangerous = (dangerous: string) => {
      inputTracker.current.reset();
      setGuardWarning(dangerous);
      void backend.write(session.id, '\x03').catch(() => undefined);
    };
    if (preferencesRef.current.commandGuard) {
      const end = input.search(/[\r\n]/);
      const candidate = end >= 0 ? inputTracker.current.value + input.slice(0, end) : input;
      const dangerous = findHighRiskCommand(input, preferencesRef.current.commandRules) || findHighRiskCommand(candidate, preferencesRef.current.commandRules);
      if (dangerous) { rejectDangerous(dangerous); return; }
    }
    if (!pasteConfirmed && preferencesRef.current.pasteWarning && isMultiLinePaste(input)) { setPendingPaste(data); return; }
    if (bracketedPaste) inputTracker.current.paste(input);
    else if (data === '\x03') { inputTracker.current.reset(); flowRef.current?.interrupt(); }
    else {
      const lines = inputTracker.current.consume(input);
      if (preferencesRef.current.commandGuard) {
        // Editing controls and Enter can share one packet. Only the completed
        // line reflects the shell's real cursor edits, so validate every line
        // before sending any part of the packet or writing command history.
        for (const line of lines) {
          const dangerous = findHighRiskCommand(line, preferencesRef.current.commandRules);
          if (dangerous) { rejectDangerous(dangerous); return; }
        }
      }
      for (const line of lines) if (line.trim()) addHistory(line, session.name);
    }
    void backend.write(session.id, data).catch((reason) => {
      // A swallowed write error is a silently lost keystroke; surface it.
      setZmodemNote(`输入写入失败：${reason instanceof Error ? reason.message : String(reason)}`);
    });
  };
  const inputHandlerRef = useRef(handleTerminalInput);
  inputHandlerRef.current = handleTerminalInput;

  useImperativeHandle(ref, () => ({
    focus: () => terminal.current?.focus(),
    search: () => setSearchOpen(true),
    fit: () => syncSize.current?.(),
    paste: () => {
      void ClipboardGetText().then((value) => { if (value) terminal.current?.paste(value); }).catch(() => setZmodemNote('无法读取系统剪贴板'));
    },
  }));

  useEffect(() => {
    if (!host.current) return;
    const term = new Terminal({
      allowProposedApi: true, cursorBlink: true, cursorStyle: 'bar', scrollback: 10000,
      fontFamily: preferences.fontFamily, fontSize: preferences.fontSize, lineHeight: preferences.terminalLineHeight, letterSpacing: preferences.terminalLetterSpacing,
      macOptionIsMeta: true, theme: themeFor(preferences),
    });
    const appearanceProvider = () => appearanceFor(preferencesRef.current);
    const directoryProvider = () => terminalDirectoryIndex.get(session.id);
    const semantic = new SemanticTerminalStream(() => preferencesRef.current.semanticColors, appearanceProvider, directoryProvider);
    let semanticTimer: number | undefined;
    const fit = new FitAddon();
    const search = new SearchAddon();
    term.loadAddon(fit); term.loadAddon(search); term.open(host.current);
    const scrollbackPreserver = installScrollbackPreserver(term, () => preferencesRef.current.preserveScrollback);
    terminal.current = term; fitAddon.current = fit; searchAddon.current = search;
    const gutter = new TerminalTimestampGutter(term, () => preferencesRef.current.showTimestamps, appearanceProvider);
    gutterRef.current = gutter;
    const ptySizes = new TerminalPtySizeSync((columns, rows) => backend.resize(session.id, columns, rows));
    const syncPtySize = () => {
      ptySizes.sync(terminalPtyColumns(term.cols), term.rows);
    };
    const fitAndResize = () => {
      const bounds = host.current?.getBoundingClientRect();
      if (!bounds || !canFitTerminal(bounds.width, bounds.height)) return;
      // The timestamp gutter is left padding on the xterm element: the fit
      // addon subtracts it, so the PTY width always equals the visible grid.
      // Full-screen apps get the full width: no gutter padding, no stamps.
      const showGutter = gutterVisible(term, preferencesRef.current.showTimestamps);
      const gutterPx = showGutter ? timestampGutterPixels(term) : 0;
      if (showGutter && !gutterPx) {
        // Cell metrics are not measured yet; retry on the next frame.
        if (terminal.current === term) requestAnimationFrame(fitAndResize);
        return;
      }
      if (term.element) term.element.style.paddingLeft = gutterPx ? gutterPx + 'px' : '';
      const proposed = fit.proposeDimensions();
      if (proposed && (proposed.cols !== term.cols || proposed.rows !== term.rows)) folding.prepareResize();
      fit.fit();
      syncPtySize();
    };
    syncSize.current = fitAndResize;
    const bufferDecorator = new TerminalBufferDecorator(term, () => preferencesRef.current.semanticColors, appearanceProvider, directoryProvider);
    bufferDecoratorRef.current = bufferDecorator;
    const vimDecoration = new TerminalVimDecoration(term, () => preferencesRef.current.vimEnhancedColors, appearanceProvider);
    const folding = new TerminalOutputFolding(term, () => preferencesRef.current.outputFolding, appearanceProvider);
    foldingRef.current = folding;
    vimDecorationRef.current = vimDecoration;
    // Coalesce decoration work into one animation frame: running the full
    // folding/decoration pass on every parsed chunk AND every render froze
    // the UI thread during output floods (cat of a huge file).
    let decorationsScheduled = false;
    const runDecorations = () => {
      decorationsScheduled = false;
      if (!host.current || terminal.current !== term) return;
      bufferDecorator.update(); vimDecoration.update(); folding.update(); gutter.update(); updateTerminalRowGuides(host.current!);
    };
    const scheduleDecorations = () => {
      if (decorationsScheduled) return;
      decorationsScheduled = true;
      requestAnimationFrame(runDecorations);
    };
    const parsedDecorationDisposable = term.onWriteParsed(() => scheduleDecorations());
    const renderDecorationDisposable = term.onRender(() => scheduleDecorations());
    const unsubscribeAppearance = subscribe(() => {
      if (terminal.current !== term) return;
      term.options.theme = themeFor(preferencesRef.current);
      bufferDecorator.update();
      vimDecoration.update();
      folding.update();
      gutter.update();
    });
    fitAndResize();
    const frame = requestAnimationFrame(() => { fitAndResize(); if (active) term.focus(); });
    const measureFont = () => {
      if (terminal.current !== term) return;
      refreshTerminalMetrics(term, preferencesRef.current.fontSize, fitAndResize);
    };
    void document.fonts.ready.then(() => requestAnimationFrame(measureFont));
    const dataDisposable = term.onData((data) => inputHandlerRef.current(data));
    const resizeDisposable = term.onResize(syncPtySize);
    const timestamps = new LineTimestamp(() => preferencesRef.current.showTimestamps, () => new Date());
    const blankLines = new BlankLineCompactor(() => preferencesRef.current.compactBlankLines);
    const screenGuard = new FullScreenGuard(semantic, timestamps, blankLines);
    const zmodem = createZmodemHandler({
      enabled: true,
      send: (data) => { void backend.writeBinary(session.id, encodeBase64(data)).catch((reason) => setZmodemNote(`传输失败：${String(reason)}`)); },
      save: async (file) => {
        const saved = await backend.saveBinaryFile(file.name, encodeBase64(file.data));
        if (saved) setTransferToast({ phase: 'done', fileName: file.name, savedPath: saved });
      },
      onOutput: (data) => flow.push(data, { zmodem: true }),
      onProgress: (progress) => setTransferToast(progress.phase === 'saved'
        ? { phase: 'done', fileName: progress.fileName }
        : { phase: 'receiving', fileName: progress.fileName, percent: progress.percent }),
      onError: (error) => setTransferToast({ phase: 'error', fileName: 'ZMODEM 传输', message: error.message }),
    });
    const selectionDisposable = term.onSelectionChange(() => {
      // Timestamps live outside the buffer, so the raw selection is already clean.
      if (preferencesRef.current.selectCopy && term.hasSelection()) void ClipboardSetText(term.getSelection()).catch(() => setZmodemNote('无法写入系统剪贴板'));
    });
    let lastSequence = 0;
    let replayFinished = false;
    const pendingPackets: { bytes: Uint8Array; sequence: number }[] = [];
    const writeBytes = (bytes: Uint8Array, flags: FlowFlags = {}) => {
      if (!flags.zmodem && preferencesRef.current.zmodemEnabled && zmodem.consume(bytes)) return;
      // Alternate-screen output (vim/top/less) must reach xterm byte-for-byte.
      for (const chunk of screenGuard.route(bytes)) term.write(chunk);
      host.current?.classList.toggle('alternate-screen', screenGuard.isActive);
      // Vim asks for the terminal colors (OSC 10/11) to pick a dark palette.
      // Replay must never re-answer old queries: vim is no longer listening.
      const colorQueries = screenGuard.tracker.takeQueries();
      if (replayFinished && !flags.replay && preferencesRef.current.vimEnhancedColors) {
        for (const query of colorQueries) void backend.write(session.id, oscColorResponse(query, appearanceProvider())).catch(() => undefined);
      }
      if (screenGuard.hasHeld) {
        window.clearTimeout(semanticTimer);
        const flushWhenIdle = () => {
          if (!screenGuard.hasHeld) return;
          // Full-screen apps own the screen; retry instead of dropping the
          // flush so held bytes land as soon as the shell returns.
          if (screenGuard.isActive) { semanticTimer = window.setTimeout(flushWhenIdle, 25); return; }
          for (const chunk of screenGuard.flushIdle()) term.write(chunk);
          // Flushing can re-hold a fresh partial escape at the tail; keep the
          // idle loop alive until every held byte has actually landed.
          if (screenGuard.hasHeld) semanticTimer = window.setTimeout(flushWhenIdle, 25);
        };
        semanticTimer = window.setTimeout(flushWhenIdle, 25);
      }
    };
    // Flood control: interactive output stays instant; sustained floods are
    // drained in small slices and the oldest backlog is dropped so the main
    // thread never starves and Ctrl+C always gets through.
    const flow = new TerminalOutputFlow({ write: (bytes, flags) => writeBytes(bytes, flags) });
    flowRef.current = flow;
    const flushPending = () => {
      pendingPackets.sort((a, b) => a.sequence - b.sequence);
      for (const packet of pendingPackets) writePacket(packet.bytes, packet.sequence);
      pendingPackets.length = 0;
    };
    const writePacket = (bytes: Uint8Array, sequence: number) => {
      if (sequence && sequence <= lastSequence) return;
      const remaining = remainingPacketBytes(bytes, sequence, lastSequence);
      // ZMODEM protocol frames must never be delayed or dropped by flood control.
      if (remaining.length) { if (zmodem.isActive()) writeBytes(remaining); else flow.push(remaining); }
      if (sequence) lastSequence = sequence;
    };
    const offData = onTerminalData((id, base64, sequence) => {
      if (id !== session.id) return;
      try {
        const bytes = decodeBase64(base64);
        if (!replayFinished) { pendingPackets.push({ bytes, sequence }); return; }
        writePacket(bytes, sequence);
      } catch { term.write('\r\n[终端数据无法解码]\r\n'); }
    });
    void backend.getOutputState(session.id).then((state) => {
      const replaySequence = Number(state.sequence) || 0;
      if (state.data && replaySequence > lastSequence) writeBytes(decodeBase64(state.data), { replay: true });
      lastSequence = Math.max(lastSequence, replaySequence);
      replayFinished = true;
      flushPending();
    }).catch(() => { replayFinished = true; flushPending(); });
    const observer = new ResizeObserver(() => requestAnimationFrame(fitAndResize));
    observer.observe(host.current);
    // Entering or leaving vim/top/less toggles the gutter padding and refits
    // so the PTY width always matches what the program can actually paint.
    const bufferChangeDisposable = term.buffer.onBufferChange(() => requestAnimationFrame(fitAndResize));
    return () => {
      cancelAnimationFrame(frame); window.clearTimeout(semanticTimer); observer.disconnect(); offData?.(); unsubscribeAppearance(); flow.dispose(); zmodem.dispose(); dataDisposable.dispose(); resizeDisposable.dispose(); selectionDisposable.dispose(); parsedDecorationDisposable.dispose(); renderDecorationDisposable.dispose(); bufferChangeDisposable.dispose(); bufferDecorator.dispose(); vimDecoration.dispose(); folding.dispose(); gutter.dispose(); scrollbackPreserver.dispose(); term.dispose();
      ptySizes.dispose();
      foldingRef.current = undefined;
      vimDecorationRef.current = undefined;
      flowRef.current = undefined;
      gutterRef.current = undefined;
      bufferDecoratorRef.current = undefined;
      syncSize.current = undefined;
      terminal.current = undefined;
    };
  }, [session.id]);

  useEffect(() => { foldingRef.current?.update(); }, [preferences.outputFolding]);
  useEffect(() => { vimDecorationRef.current?.update(); }, [preferences.vimEnhancedColors]);
  useEffect(() => { syncSize.current?.(); gutterRef.current?.update(); }, [preferences.showTimestamps]);

  // Directory metadata feeds true file-type colors for plain ls output. The
  // shared poller keeps the session's cwd listing fresh; re-decorate visible
  // rows whenever a new listing lands (no-op while the key is unchanged).
  useEffect(() => {
    if (!preferences.semanticColors) return;
    let lastVersion = terminalDirectoryIndex.version;
    const timer = window.setInterval(() => {
      if (terminalDirectoryIndex.version === lastVersion) return;
      lastVersion = terminalDirectoryIndex.version;
      requestAnimationFrame(() => bufferDecoratorRef.current?.update());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [session.id, preferences.semanticColors]);

  useEffect(() => {
    if (!terminal.current) return;
    terminal.current.options.fontFamily = preferences.fontFamily;
    terminal.current.options.fontSize = preferences.fontSize;
    terminal.current.options.lineHeight = preferences.terminalLineHeight;
    terminal.current.options.letterSpacing = preferences.terminalLetterSpacing;
    terminal.current.options.theme = themeFor(preferences);
    requestAnimationFrame(() => syncSize.current?.());
  }, [preferences.fontFamily, preferences.fontSize, preferences.terminalLineHeight, preferences.terminalLetterSpacing, preferences.theme, preferences.terminalPalette]);
  useEffect(() => { if (active) requestAnimationFrame(() => { syncSize.current?.(); if (terminal.current && !['error', 'disconnected', 'closed'].includes(session.state)) terminal.current.focus(); }); }, [active]);

  // A stopped session must not show a live blinking cursor or steal focus.
  useEffect(() => {
    const term = terminal.current;
    if (!term) return;
    const ended = ['error', 'disconnected', 'closed'].includes(session.state);
    term.options.cursorBlink = !ended;
    term.options.cursorInactiveStyle = ended ? 'none' : 'outline';
    if (ended) term.blur();
    else if (active) term.focus();
  }, [session.state, active]);

  useEffect(() => {
    if (!transferToast || transferToast.phase === 'receiving') return;
    const timer = window.setTimeout(() => setTransferToast(undefined), transferToast.phase === 'error' ? 8_000 : 10_000);
    return () => window.clearTimeout(timer);
  }, [transferToast]);

  const find = (backwards = false) => {
    if (!query) return;
    const options = { caseSensitive, decorations: { matchOverviewRuler: '#a78bfa', activeMatchColorOverviewRuler: '#52dbc1' } };
    if (backwards) searchAddon.current?.findPrevious(query, options); else searchAddon.current?.findNext(query, options);
  };

  const pastePreview = unbracketTerminalPaste(pendingPaste);

  return <div className={`terminal-view ${active ? 'active' : ''}`} onMouseDown={onActivate}>
    {pendingPaste && <Modal title="确认多行粘贴" subtitle={`${pastePreview.split(/\r\n|\r|\n/).length} 行内容将发送到当前终端。`} onClose={() => setPendingPaste('')} size="medium" footer={<><button className="button secondary" onClick={() => setPendingPaste('')}>取消</button><button className="button primary" onClick={() => { setPendingPaste(''); handleTerminalInput(pendingPaste, true); }}>确认粘贴</button></>}><pre className="paste-preview">{pastePreview.slice(0, 2000)}</pre></Modal>}
    {guardWarning && <Modal title="高风险命令已拦截" subtitle="该命令没有发送到终端。请确认影响后再使用其他安全方式。" onClose={() => setGuardWarning('')} size="small" footer={<button className="button primary" onClick={() => setGuardWarning('')}>知道了</button>}><div className="blocked-command"><code>{guardWarning}</code><p>命令命中了当前高风险规则，可在偏好设置中修改规则。</p></div></Modal>}
    <div className={`terminal-host ${preferences.outputFolding ? 'folding' : ''}`} ref={host} onContextMenu={(event) => {
      const term = terminal.current;
      if (!term) return;
      if (preferencesRef.current.rightClickPaste) {
        // Default one-click paste (WindTerm style). The clone/find menu
        // stays available on the tab strip's right-click.
        event.preventDefault(); event.stopPropagation();
        void ClipboardGetText().then((value) => { if (value && terminal.current === term) term.paste(value); }).catch(() => setZmodemNote('无法读取系统剪贴板'));
        return;
      }
      if (!onContextMenu) return;
      event.preventDefault(); event.stopPropagation();
      onContextMenu(event);
    }} onPasteCapture={(event) => {
      const value = event.clipboardData.getData('text/plain');
      if (!value) return;
      event.preventDefault(); event.stopPropagation(); terminal.current?.paste(value);
    }} />
    {transferToast && <TransferToast transfer={transferToast} onReveal={(path) => void backend.revealInFinder(path)} onClose={() => setTransferToast(undefined)} />}
    {searchOpen && <div className="terminal-search" onMouseDown={(event) => event.stopPropagation()}>
      <Search size={15} /><input autoFocus value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); find(event.shiftKey); } if (event.key === 'Escape') setSearchOpen(false); }} placeholder="在终端中查找" />
      <button className={caseSensitive ? 'selected' : ''} onClick={() => setCaseSensitive(!caseSensitive)} title="区分大小写">Aa</button>
      <IconButton label="上一个匹配项" onClick={() => find(true)}><ArrowUp size={15} /></IconButton><IconButton label="下一个匹配项" onClick={() => find()}><ArrowDown size={15} /></IconButton><IconButton label="关闭搜索" onClick={() => setSearchOpen(false)}><X size={15} /></IconButton>
    </div>}
    {session.state === 'connecting' && <div className="terminal-state"><LoaderCircle className="spin" size={25} /><strong>正在建立连接</strong><span>{session.message || '正在协商安全会话…'}</span></div>}
    {['error', 'disconnected', 'closed'].includes(session.state) && <div className="terminal-disconnected" data-state={session.state} onContextMenu={(event) => event.stopPropagation()}>
      <span className="terminal-disconnected-glyph">{session.state === 'closed' ? <Power size={14} /> : <CircleAlert size={15} />}</span>
      <div className="terminal-disconnected-text"><strong>{session.state === 'closed' ? '会话已关闭' : '连接已中断'}</strong><span title={session.message || undefined}>{session.message || '终端会话已停止。'}</span></div>
      <button className="button secondary" onClick={() => onReconnect({ cols: terminalPtyColumns(terminal.current?.cols ?? 100), rows: terminal.current?.rows ?? 30 })}><RotateCcw size={13} />重新连接</button>
    </div>}
  </div>;
});
