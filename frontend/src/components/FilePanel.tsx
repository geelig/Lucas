import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowUp, ChevronRight, CircleX, Copy, Download, Edit3, Eye, EyeOff, File, FileUp, Folder, FolderOpen, FolderPlus, FolderSync, Home, LoaderCircle, RefreshCw, Trash2, Upload, X } from 'lucide-react';
import { ClipboardSetText, OnFileDrop, OnFileDropOff } from '../../wailsjs/runtime/runtime';
import type { FileEntry, Session, Transfer } from '../types';
import { backend } from '../backend';
import { formatBytes, joinPath, parentPath, sortFiles } from '../utils';
import { ConfirmDialog, EmptyState, IconButton, Modal } from './UI';
import { FinderFolder } from './FinderFolder';
import { HorizontalScrollbar } from './HorizontalScrollbar';
import { shouldSyncFileDirectory } from '../fileFollow';
import { terminalDirectoryIndex } from '../terminalDirectoryIndex';

type OperationType = 'mkdir' | 'rename' | 'upload' | 'download';
type Operation = { type: OperationType; entry?: FileEntry; base?: string };
type SortKey = 'name' | 'size' | 'modified';
type Menu = { x: number; y: number; entry?: FileEntry };

export type FileMenuAction = 'open' | 'download' | 'rename' | 'copy-path' | 'mkdir-child' | 'upload-here' | 'delete' | 'mkdir' | 'upload' | 'refresh' | 'toggle-hidden';

export function fileMenuActions(entry?: Pick<FileEntry, 'isDir'>): FileMenuAction[] {
  if (!entry) return ['mkdir', 'upload', 'refresh', 'toggle-hidden'];
  if (entry.isDir) return ['open', 'mkdir-child', 'upload-here', 'rename', 'copy-path', 'delete'];
  return ['download', 'rename', 'copy-path', 'delete'];
}

export function formatFileTime(value?: string): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  const pad = (number: number) => String(number).padStart(2, '0');
  return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

export function formatFileSize(value: number): string {
  return value === 0 ? '0 Bytes' : formatBytes(value);
}

export function uploadDestination(localPath: string, directory: string, remotePath = ''): string {
  return remotePath || joinPath(directory, localPath.split(/[\\/]/).pop() || 'upload');
}

// Wails reports drop coordinates in webview CSS pixels. Decide by geometry so
// an overlay under the cursor can never swallow the drop.
export function dropInsidePanel(rect: { left: number; right: number; top: number; bottom: number }, x: number, y: number): boolean {
  return Number.isFinite(x) && Number.isFinite(y) && x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
}

export function initialOperationRemotePath(type: OperationType, entry: FileEntry | undefined, base: string | undefined): string {
  return type === 'upload' ? '' : entry?.path || base || '';
}

/** Cheap change detector for background refreshes: skip re-renders when the
 * directory listing is byte-for-byte equivalent. */
export function entriesSignature(entries: FileEntry[]): string {
  return entries.map((entry) => [entry.path, entry.isDir ? 1 : 0, entry.size, entry.modified, entry.permissions, entry.owner, entry.group, entry.symlink ? 1 : 0].join('\u0000')).join('\u0001');
}

/** Keep the user's selection across a background refresh; drop it only when
 * the selected entry actually disappeared. */
export function retainSelection(selected: FileEntry | undefined, entries: FileEntry[]): FileEntry | undefined {
  return selected ? entries.find((entry) => entry.path === selected.path) : undefined;
}

export function fileTypeLabel(entry: FileEntry): string {
  if (entry.isDir) return '目录';
  if (entry.symlink) return '链接';
  const name = entry.name.toLowerCase();
  if (name.endsWith('.tar.gz') || name.endsWith('.tgz')) return 'Tar 归档文件';
  if (name.endsWith('.zip')) return 'Zip 归档文件';
  if (name.endsWith('.sh')) return 'Shell 脚本';
  if (name.endsWith('.log')) return '应用程序日志';
  if (name.endsWith('.txt')) return '纯文本文档';
  const extension = entry.name.includes('.') ? entry.name.split('.').pop()?.toUpperCase() : '';
  return extension ? `${extension} 文件` : '文件';
}

type FilePanelProps = {
  session: Session; transfers: Transfer[]; dock: 'left' | 'right' | 'bottom'; onClose: () => void;
  followCwd: boolean; onToggleFollowCwd: () => void;
  notify: (message: string, tone?: 'success' | 'error' | 'info') => void;
};

export function FilePanel(props: FilePanelProps) {
  return <SessionFilePanel key={props.session.id} {...props} />;
}

function SessionFilePanel({ session, transfers, dock, followCwd, onToggleFollowCwd, onClose, notify }: FilePanelProps) {
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [path, setPath] = useState('');
  const [pathInput, setPathInput] = useState('');
  const [showHidden, setShowHidden] = useState(false);
  const [selected, setSelected] = useState<FileEntry>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [operation, setOperation] = useState<Operation>();
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [menu, setMenu] = useState<Menu>();
  const [name, setName] = useState('');
  const [localPath, setLocalPath] = useState('');
  const [remotePath, setRemotePath] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('name');
  const [ascending, setAscending] = useState(true);
  const [dragging, setDragging] = useState(false);
  const request = useRef(0);
  const fileTable = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLElement>(null);
  const entriesRef = useRef<FileEntry[]>([]);
  entriesRef.current = entries;
  const supported = session.protocol === 'local' || session.protocol === 'ssh' || session.protocol === 'ftp';

  const load = useCallback(async (target = path) => {
    if (!supported || !['connected', 'connecting'].includes(session.state)) return;
    const token = ++request.current;
    setLoading(true); setError('');
    try {
      const result = await backend.listFiles(session.id, target);
      if (token !== request.current) return;
      terminalDirectoryIndex.set(session.id, result.path, result.entries);
      setEntries(result.entries); setPath(result.path); setPathInput(result.path); setSelected(undefined);
    } catch (reason) {
      if (token === request.current) {
        const message = reason instanceof Error ? reason.message : String(reason);
        setError(target ? `${target}: ${message}` : message);
      }
    }
    finally { if (token === request.current) setLoading(false); }
  }, [session.id, session.state, supported, path]);

  useEffect(() => {
    if (shouldSyncFileDirectory(session.cwd, path, followCwd)) void load(session.cwd);
    else if (!path) void load('');
    return () => { request.current += 1; };
  }, [session.id, session.cwd, followCwd]);

  useEffect(() => {
    if (!supported || !followCwd || !backend.isDesktop()) return;
    if (!['connected', 'connecting'].includes(session.state)) return;
    let stopped = false;
    let pending = false;
    const synchronize = async () => {
      if (stopped || pending) return;
      pending = true;
      try {
        // Authoritative source: the shell's real cwd observed from the OS.
        // Falls back to the last known value when the host has no /proc.
        const cwd = await backend.refreshSessionCwd(session.id);
        if (!stopped && shouldSyncFileDirectory(cwd, path, followCwd)) await load(cwd);
      } catch { /* The next tick can recover from a closing session. */ }
      finally { pending = false; }
    };
    void synchronize();
    const timer = window.setInterval(() => void synchronize(), 1000);
    return () => { stopped = true; window.clearInterval(timer); };
  }, [session.id, session.state, supported, followCwd, path, load]);

  // Auto-refresh: files created/removed from the terminal must show up without
  // a manual click. Silently poll the visible directory; keep selection, never
  // fight an in-flight user navigation (request-token guard), and only surface
  // an error after two consecutive failures so network blips do not flash.
  useEffect(() => {
    if (!supported || session.state !== 'connected' || !path) return;
    let stopped = false;
    let pending = false;
    let failures = 0;
    const refresh = async () => {
      if (stopped || pending || document.hidden) return;
      pending = true;
      const token = request.current;
      try {
        const result = await backend.listFiles(session.id, path);
        if (stopped || token !== request.current) return;
        terminalDirectoryIndex.set(session.id, result.path, result.entries);
        failures = 0;
        if (entriesSignature(entriesRef.current) !== entriesSignature(result.entries)) {
          setEntries(result.entries);
          setSelected((previous) => retainSelection(previous, result.entries));
        }
        setError((current) => current ? '' : current);
      } catch (reason) {
        if (stopped || token !== request.current) return;
        failures += 1;
        if (failures >= 2) setError(reason instanceof Error ? reason.message : String(reason));
      } finally { pending = false; }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 2000);
    window.addEventListener('focus', refresh);
    return () => { stopped = true; window.clearInterval(timer); window.removeEventListener('focus', refresh); };
  }, [session.id, session.state, supported, path]);

  const visible = useMemo(() => {
    const filtered = entries.filter((entry) => showHidden || !entry.name.startsWith('.'));
    const sorted = sortFiles(filtered);
    if (sortKey === 'name') return ascending ? sorted : sorted.reverse();
    return sorted.sort((a, b) => {
      const result = sortKey === 'size' ? a.size - b.size : (a.modified || '').localeCompare(b.modified || '');
      return ascending ? result : -result;
    });
  }, [entries, showHidden, sortKey, ascending]);
  const activeTransfers = transfers.filter((item) => (!item.sessionId || item.sessionId === session.id) && item.state === 'running');

  const openOperation = (type: Operation['type'], entry?: FileEntry, base?: string) => {
    setOperation({ type, entry, base }); setSelected(entry);
    setName(type === 'rename' ? entry?.name || '' : '');
    setRemotePath(initialOperationRemotePath(type, entry, base));
    setLocalPath(type === 'download' ? `~/Downloads/${entry?.name || 'download'}` : '');
  };
  const showMenu = (event: React.MouseEvent, entry?: FileEntry) => {
    event.preventDefault(); event.stopPropagation();
    if (entry) setSelected(entry);
    setMenu({ x: Math.min(event.clientX, window.innerWidth - 215), y: Math.min(event.clientY, window.innerHeight - 250), entry });
  };
  const copyPath = async (target: string) => {
    try { await ClipboardSetText(target); notify('已复制路径', 'success'); }
    catch (reason) { notify(reason instanceof Error ? reason.message : String(reason), 'error'); }
  };
  const runMenuAction = (action: FileMenuAction, entry?: FileEntry) => {
    setMenu(undefined);
    if (!entry) {
      if (action === 'mkdir') openOperation('mkdir');
      if (action === 'upload') openOperation('upload');
      if (action === 'refresh') void load();
      if (action === 'toggle-hidden') setShowHidden((value) => !value);
      return;
    }
    if (action === 'open') void load(entry.path);
    if (action === 'download') openOperation('download', entry);
    if (action === 'rename') openOperation('rename', entry);
    if (action === 'copy-path') void copyPath(entry.path);
    if (action === 'mkdir-child') openOperation('mkdir', undefined, entry.path);
    if (action === 'upload-here') openOperation('upload', undefined, entry.path);
    if (action === 'delete') { setSelected(entry); setDeleteConfirm(true); }
  };
  const menuActionMeta = (action: FileMenuAction, entry?: FileEntry): { icon: React.ReactNode; label: string; danger?: boolean } => {
    switch (action) {
      case 'open': return { icon: <FolderOpen size={15} />, label: '打开文件夹' };
      case 'download': return { icon: <Download size={15} />, label: '下载' };
      case 'rename': return { icon: <Edit3 size={15} />, label: '重命名' };
      case 'copy-path': return { icon: <Copy size={15} />, label: '复制路径' };
      case 'mkdir-child': return { icon: <FolderPlus size={15} />, label: '新建子文件夹' };
      case 'upload-here': return { icon: <Upload size={15} />, label: '上传到此文件夹' };
      case 'delete': return { icon: <Trash2 size={15} />, label: entry?.isDir ? '删除文件夹' : '删除文件', danger: true };
      case 'mkdir': return { icon: <FolderPlus size={15} />, label: '新建文件夹' };
      case 'upload': return { icon: <Upload size={15} />, label: '上传文件' };
      case 'refresh': return { icon: <RefreshCw size={15} />, label: '刷新' };
      case 'toggle-hidden': return { icon: showHidden ? <EyeOff size={15} /> : <Eye size={15} />, label: showHidden ? '隐藏隐藏文件' : '显示隐藏文件' };
    }
  };
  const runOperation = async () => {
    if (!operation) return;
    const currentOperation = operation;
    try {
      if (currentOperation.type === 'mkdir') await backend.mkdir(session.id, joinPath(currentOperation.base || path, name));
      if (currentOperation.type === 'rename' && currentOperation.entry) await backend.renameFile(session.id, currentOperation.entry.path, joinPath(path, name));
      if (currentOperation.type === 'upload') await backend.upload(session.id, localPath, uploadDestination(localPath, currentOperation.base || path, remotePath));
      if (currentOperation.type === 'download') await backend.download(session.id, remotePath, localPath);
      if (currentOperation.type === 'upload') notify('上传完成', 'success');
      else if (currentOperation.type === 'download') notify(`下载完成：${localPath}`, 'success');
      else notify('文件操作已完成', 'success');
      setOperation(undefined); await load();
    } catch (reason) {
      const action = currentOperation.type === 'upload' ? '上传' : currentOperation.type === 'download' ? '下载' : '文件操作';
      notify(`${action}失败：${reason instanceof Error ? reason.message : String(reason)}`, 'error');
    }
  };
  const remove = async () => {
    if (!selected) return;
    try { await backend.deleteFile(session.id, selected.path); notify(`已删除 ${selected.name}`, 'success'); setSelected(undefined); await load(); }
    catch (reason) { notify(reason instanceof Error ? reason.message : String(reason), 'error'); }
  };
  const uploadPaths = useCallback(async (paths: unknown) => {
    // The native drop event can deliver null/undefined; never let a bad
    // payload crash the panel (and with it the whole React tree).
    const localPaths = Array.isArray(paths)
      ? paths.filter((localPath): localPath is string => typeof localPath === 'string' && localPath.trim() !== '')
      : [];
    if (!localPaths.length) return;
    try {
      await Promise.all(localPaths.map((localPath) => backend.upload(session.id, localPath, uploadDestination(localPath, path))));
      notify(`已上传 ${localPaths.length} 个文件`, 'success');
      await load();
    } catch (reason) { notify(`上传失败：${reason instanceof Error ? reason.message : String(reason)}`, 'error'); }
  }, [session.id, path, load, notify]);

  useEffect(() => {
    if (!supported) return;
    const runtime = (window as unknown as { runtime?: { OnFileDrop?: unknown } }).runtime;
    if (typeof runtime?.OnFileDrop !== 'function') return;
    // useDropTarget=false: Wails resolves the target with elementFromPoint at
    // drop time, but the drop overlay sits exactly under the cursor and is
    // not a drop target, so the upload used to be silently discarded. Route
    // drops by panel geometry instead and keep the overlay click-through.
    OnFileDrop((x, y, paths) => {
      setDragging(false);
      const panel = panelRef.current;
      if (!panel) return;
      if (!dropInsidePanel(panel.getBoundingClientRect(), x, y)) return;
      void uploadPaths(paths);
    }, false);
    return () => OnFileDropOff();
  }, [supported, uploadPaths]);

  // Finder drops arrive through the native Wails OnFileDrop event above. The
  // DOM drop handler only swallows the default action: letting the webview
  // navigate to the dropped file used to white-screen the whole app.
  const onDomDrop = (event: React.DragEvent) => { event.preventDefault(); setDragging(false); };
  const onDomDragOver = (event: React.DragEvent) => {
    if (!Array.from(event.dataTransfer?.types || []).includes('Files')) return;
    event.preventDefault();
    setDragging(true);
  };
  const crumbs = path && path !== '~' ? path.split('/').filter(Boolean) : [];
  const changeSort = (key: SortKey) => {
    if (sortKey === key) setAscending((value) => !value);
    else { setSortKey(key); setAscending(true); }
  };
  const sortMark = (key: SortKey) => sortKey === key ? (ascending ? ' ↑' : ' ↓') : '';

  return <aside ref={panelRef} className={`file-panel dock-${dock}`} onDragOver={onDomDragOver} onDragLeave={(event) => { if (event.target === event.currentTarget) setDragging(false); }} onDrop={onDomDrop}>
    <header className="file-header"><div><span className="eyebrow">文件管理器</span><h2>{session.protocol === 'local' ? '本地文件' : session.protocol === 'ftp' ? 'FTP 文件' : '远程文件'}</h2></div><IconButton label="关闭文件面板" onClick={onClose}><X size={17} /></IconButton></header>
    {!supported ? <EmptyState icon={<Folder size={28} />} title="此协议不支持文件管理"><p>本地终端、SSH 和 FTP 会话可使用文件管理。</p></EmptyState> : <>
      <div className="file-toolbar"><IconButton label="返回上级目录" disabled={!path || path === '/' || path === '~'} onClick={() => void load(parentPath(path))}><ArrowUp size={16} /></IconButton><IconButton label="主目录" onClick={() => void load('')}><Home size={16} /></IconButton><IconButton label="刷新" onClick={() => void load()}><RefreshCw size={16} className={loading ? 'spin' : ''} /></IconButton><button type="button" className={`file-follow-button ${followCwd ? 'selected' : ''}`} aria-label={followCwd ? '关闭跟随终端目录' : '开启并立即跟随终端目录'} aria-pressed={followCwd} title={followCwd ? '关闭跟随终端目录' : '开启并立即跟随终端目录'} onClick={onToggleFollowCwd}><FolderSync size={16} /></button><span /><IconButton label={showHidden ? '隐藏隐藏文件' : '显示隐藏文件'} className={showHidden ? 'selected' : ''} onClick={() => setShowHidden(!showHidden)}>{showHidden ? <Eye size={16} /> : <EyeOff size={16} />}</IconButton><IconButton label="新建文件夹" onClick={() => openOperation('mkdir')}><FolderPlus size={16} /></IconButton><IconButton label="上传文件" onClick={() => openOperation('upload')}><Upload size={16} /></IconButton></div>
      <form className="path-bar" onSubmit={(event) => { event.preventDefault(); void load(pathInput); }}><button type="button" onClick={() => void load(parentPath(path))} aria-label="上级目录"><ArrowLeft size={14} /></button><input value={pathInput} onChange={(event) => setPathInput(event.target.value)} placeholder="路径" aria-label="当前路径" /><button type="submit">前往</button></form>
      {path && <div className="breadcrumbs"><button onClick={() => void load(path.startsWith('~') ? '~' : '/')}><Home size={12} /></button>{crumbs.map((crumb, index) => <span key={`${crumb}-${index}`}><ChevronRight size={11} /><button onClick={() => void load(`${path.startsWith('~') ? '~/' : path.startsWith('/') ? '/' : ''}${crumbs.slice(0, index + 1).join('/')}`)}>{crumb}</button></span>)}</div>}
      <div id={`file-table-${session.id}`} ref={fileTable} className="file-table" onContextMenu={(event) => showMenu(event)}>
      <div className="file-table-heading"><button onClick={() => changeSort('name')}>名称{sortMark('name')}</button><button onClick={() => changeSort('modified')}>修改时间{sortMark('modified')}</button><span>类型</span><button onClick={() => changeSort('size')}>大小{sortMark('size')}</button><span>权限</span><span>所有者</span><span>分组</span></div>
      <div className="file-list">
        {loading && !entries.length && <div className="file-loading"><LoaderCircle className="spin" size={22} /><span>正在读取目录…</span></div>}
        {error && <EmptyState icon={<CircleX size={26} />} title="无法读取此文件夹"><p>{error}</p><button className="button secondary" onClick={() => void load()}>重试</button></EmptyState>}
        {!loading && !error && !visible.length && <EmptyState icon={<Folder size={28} />} title="此文件夹为空"><p>新建文件夹，或将文件拖到这里上传。</p></EmptyState>}
        {visible.map((entry) => <div key={entry.path} className={`file-row ${entry.isDir ? 'directory' : ''} ${selected?.path === entry.path ? 'selected' : ''}`} tabIndex={0} onClick={() => setSelected(entry)} onContextMenu={(event) => showMenu(event, entry)} onDoubleClick={() => entry.isDir ? void load(entry.path) : openOperation('download', entry)} onKeyDown={(event) => { if (event.key === 'Enter') entry.isDir ? void load(entry.path) : openOperation('download', entry); }}>
          <span className="file-name" title={entry.path}><span className={`file-kind ${entry.isDir ? 'directory' : ''}`}>{entry.isDir ? <FinderFolder size={17} /> : <File size={16} />}</span><strong>{entry.name}</strong></span><time className="file-date">{formatFileTime(entry.modified)}</time><span className="file-type">{fileTypeLabel(entry)}</span><span className="file-size">{entry.isDir ? '' : formatFileSize(entry.size)}</span><code className="file-permissions">{entry.permissions || '—'}</code><span className="file-owner">{entry.owner || '—'}</span><span className="file-group">{entry.group || '—'}</span>
        </div>)}
      </div>
      </div>
      <HorizontalScrollbar target={fileTable} targetId={`file-table-${session.id}`} label="横向查看文件内容" refreshKey={session.id} />
      {selected && <div className="file-selection-bar"><span title={selected.path}>{selected.name}</span><IconButton label="重命名" onClick={() => openOperation('rename', selected)}><Edit3 size={15} /></IconButton>{!selected.isDir && <IconButton label="下载" onClick={() => openOperation('download', selected)}><Download size={15} /></IconButton>}<IconButton label="删除" className="danger-icon" onClick={() => setDeleteConfirm(true)}><Trash2 size={15} /></IconButton></div>}
      {activeTransfers.length > 0 && <div className="transfer-tray">{activeTransfers.slice(-3).map((transfer) => {
        const progress = transfer.total > 0 ? Math.min(100, Math.round(transfer.transferred / transfer.total * 100)) : 0;
        return <div className="transfer-item" key={transfer.id}><div><span>{transfer.direction === 'download' ? <Download size={13} /> : <FileUp size={13} />}{transfer.name}</span><small>{formatBytes(transfer.transferred)} / {formatBytes(transfer.total)}</small><IconButton label="取消传输" onClick={() => void backend.cancelTransfer(transfer.id)}><X size={13} /></IconButton></div><div className={`progress-track ${!transfer.total ? 'indeterminate' : ''}`}><i style={{ width: `${progress}%` }} /></div></div>;
      })}</div>}
      <footer className="file-footer"><span>{visible.length} 个项目{entries.length !== visible.length ? ` · ${entries.length - visible.length} 个已隐藏` : ''}</span><span>{session.protocol === 'ssh' ? 'SFTP' : session.protocol.toUpperCase()}</span></footer>
      {dragging && <div className="file-drop-overlay"><Upload size={30} /><strong>松开以上传</strong><span>{path || '主目录'}</span></div>}
    </>}
    {operation && operation.type !== 'download' && <Modal title={operation.type === 'mkdir' ? '新建文件夹' : operation.type === 'rename' ? '重命名' : '上传文件'} onClose={() => setOperation(undefined)} size="small" footer={<><button className="button secondary" onClick={() => setOperation(undefined)}>取消</button><button className="button primary" onClick={() => void runOperation()}>{operation.type === 'upload' ? '开始上传' : '确定'}</button></>}>
      <div className="form-grid single">{['mkdir', 'rename'].includes(operation.type) && <label className="field"><span>名称</span><input value={name} onChange={(event) => setName(event.target.value)} placeholder="文件夹名称" /></label>}{operation.type === 'upload' && <><label className="field"><span>本地文件路径</span><div className="input-with-icon"><input value={localPath} onChange={(event) => setLocalPath(event.target.value)} placeholder="/Users/you/Documents/file.zip" /><button type="button" onClick={() => void backend.pickFile('选择要上传的文件').then((picked) => { if (picked) setLocalPath(picked); })}>选择</button></div></label><label className="field"><span>远程保存路径</span><input value={remotePath} onChange={(event) => setRemotePath(event.target.value)} placeholder={joinPath(operation.base || path, 'file.zip')} /></label><p className="field-help">也可以直接从 Finder 拖放文件到此面板。</p></>}</div>
    </Modal>}
    {operation?.type === 'download' && <Modal title="下载文件" onClose={() => setOperation(undefined)} size="small" footer={<><button className="button secondary" onClick={() => setOperation(undefined)}>取消</button><button className="button primary" onClick={() => void runOperation()}><Download size={15} />下载</button></>}><div className="form-grid single"><label className="field"><span>远程文件</span><input value={remotePath} readOnly /></label><label className="field"><span>保存到</span><div className="input-with-icon"><input value={localPath} onChange={(event) => setLocalPath(event.target.value)} /><button type="button" onClick={() => void backend.pickSavePath(operation.entry?.name || 'download').then((picked) => { if (picked) setLocalPath(picked); })}>选择</button></div></label></div></Modal>}
    {deleteConfirm && selected && <ConfirmDialog title={`删除 ${selected.name}？`} message={selected.isDir ? '此文件夹及其全部内容将被永久删除。' : '此文件将被永久删除。'} onClose={() => setDeleteConfirm(false)} onConfirm={() => { setDeleteConfirm(false); void remove(); }} />}
    {menu && <><button className="menu-dismiss" aria-label="关闭菜单" onClick={() => setMenu(undefined)} onContextMenu={(event) => { event.preventDefault(); setMenu(undefined); }} /><div className="context-menu" style={{ left: menu.x, top: menu.y }}>
      {fileMenuActions(menu.entry).map((action) => {
        const meta = menuActionMeta(action, menu.entry);
        return <Fragment key={action}>{action === 'delete' && <div className="menu-separator" />}<button className={meta.danger ? 'danger-text' : ''} onClick={() => runMenuAction(action, menu.entry)}>{meta.icon}{meta.label}</button></Fragment>;
      })}
    </div></>}
  </aside>;
}
