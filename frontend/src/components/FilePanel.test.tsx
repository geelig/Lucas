import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { FileEntry, Session } from '../types';
import { FilePanel, dropInsidePanel, entriesSignature, fileTypeLabel, formatFileSize, formatFileTime, initialOperationRemotePath, retainSelection, uploadDestination } from './FilePanel';
import { normalizeTransfer, normalizeTransferUpdate } from '../backend';
import { mergeTransfer } from '../hooks/useBackendEvents';

const session: Session = { id: 'local', profileId: 'p', name: 'Local', protocol: 'local', state: 'connected' };

describe('Finder-like file table', () => {
  it('isolates operation state by session identity', () => {
    const props = { session, transfers: [], dock: 'left' as const, followCwd: true, onToggleFollowCwd: () => undefined, onClose: () => undefined, notify: () => undefined };
    const first = FilePanel(props);
    const second = FilePanel({ ...props, session: { ...session, id: 'other' } });
    expect(first.key).toBe(session.id);
    expect(second.key).toBe('other');
    expect(second.type).toBe(first.type);
  });

  it('renders all requested columns in the reference order', () => {
    const html = renderToStaticMarkup(<FilePanel session={session} transfers={[]} dock="left" followCwd onToggleFollowCwd={() => undefined} onClose={() => undefined} notify={() => undefined} />);
    for (const label of ['名称', '修改时间', '类型', '大小', '权限', '所有者', '分组']) expect(html).toContain(label);
    expect(html.indexOf('名称')).toBeLessThan(html.indexOf('修改时间'));
    expect(html.indexOf('修改时间')).toBeLessThan(html.indexOf('类型'));
    expect(html.indexOf('类型')).toBeLessThan(html.indexOf('大小'));
    expect(html).not.toContain('<span>跟随目录</span>');
  });

  it('formats full timestamps, zero sizes and common file types', () => {
    expect(formatFileTime('2026-11-24T03:08:04Z')).toMatch(/^2026\/11\/24 \d{2}:\d{2}:04$/);
    expect(formatFileSize(0)).toBe('0 Bytes');
    expect(fileTypeLabel({ name: 'master.zip', path: '', size: 1, isDir: false } as FileEntry)).toBe('Zip 归档文件');
    expect(fileTypeLabel({ name: 'restart.sh', path: '', size: 1, isDir: false } as FileEntry)).toBe('Shell 脚本');
    expect(fileTypeLabel({ name: 'projects', path: '', size: 0, isDir: true } as FileEntry)).toBe('目录');
  });

  it('keeps sparse transfer progress scoped to its original session', () => {
    const initial = normalizeTransfer({ id: 't1', sessionId: 'local', name: 'report.txt', direction: 'upload' });
    const transfer = mergeTransfer(initial, normalizeTransferUpdate({ id: 't1', done: 5, total: 10 }));
    const props = { transfers: [transfer], dock: 'left' as const, followCwd: true, onToggleFollowCwd: () => undefined, onClose: () => undefined, notify: () => undefined };

    expect(renderToStaticMarkup(<FilePanel {...props} session={session} />)).toContain('report.txt');
    expect(renderToStaticMarkup(<FilePanel {...props} session={{ ...session, id: 'other' }} />)).not.toContain('transfer-item');
  });

  it('uses the local basename for a default FTP upload destination', () => {
    expect(initialOperationRemotePath('upload', undefined, undefined)).toBe('');
    expect(uploadDestination('/tmp/a.txt', '/incoming')).toBe('/incoming/a.txt');
    expect(uploadDestination('C:\\Users\\test\\a.txt', '/incoming')).toBe('/incoming/a.txt');
    expect(uploadDestination('/tmp/a.txt', '/incoming', '/custom/b.txt')).toBe('/custom/b.txt');
  });

  it('routes native drops by panel geometry, including the overlay area', () => {
    const rect = { left: 100, right: 420, top: 60, bottom: 700 };
    // The centre is where the "松开以上传" overlay sits; it must still upload.
    expect(dropInsidePanel(rect, 260, 380)).toBe(true);
    expect(dropInsidePanel(rect, 100, 60)).toBe(true);
    expect(dropInsidePanel(rect, 420, 700)).toBe(true);
    expect(dropInsidePanel(rect, 99, 380)).toBe(false);
    expect(dropInsidePanel(rect, 260, 701)).toBe(false);
    expect(dropInsidePanel(rect, Number.NaN, 380)).toBe(false);
  });

  it('detects terminal-side file changes for auto refresh without re-render churn', () => {
    const file = { name: '0911.txt', path: '/root/0911.txt', size: 0, isDir: false, modified: '2026-12-28T14:06:50Z' } as FileEntry;
    const zip = { name: 'nginx.zip', path: '/root/nginx.zip', size: 4129, isDir: false, modified: '2026-12-28T14:07:00Z' } as FileEntry;
    const before = [file, zip];
    // Same listing re-fetched: identical signature, no state update.
    expect(entriesSignature(before)).toBe(entriesSignature([{ ...file }, { ...zip }]));
    // rm -rf in the terminal: signature changes so the panel refreshes.
    expect(entriesSignature([])).not.toBe(entriesSignature(before));
    // touch/append in the terminal changes size or mtime.
    expect(entriesSignature([{ ...file, size: 3 }])).not.toBe(entriesSignature(before));
    expect(entriesSignature([{ ...file, modified: '2026-12-28T14:09:00Z' }])).not.toBe(entriesSignature(before));
  });

  it('keeps the selection across refresh and drops it when the file is deleted', () => {
    const file = { name: 'a.txt', path: '/root/a.txt', size: 1, isDir: false } as FileEntry;
    const refreshed = { ...file, size: 2 };
    expect(retainSelection(file, [refreshed])).toBe(refreshed);
    expect(retainSelection(file, [])).toBeUndefined();
    expect(retainSelection(undefined, [refreshed])).toBeUndefined();
  });
});
