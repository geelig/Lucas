import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fileMenuActions } from './components/FilePanel';

const read = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8');

describe('file manager context menu', () => {
  it('offers download, rename, copy and delete for files (no folder-only actions)', () => {
    expect(fileMenuActions({ isDir: false })).toEqual(['download', 'rename', 'copy-path', 'delete']);
  });

  it('offers open, subfolder, upload-here, rename, copy and delete for folders', () => {
    expect(fileMenuActions({ isDir: true })).toEqual(['open', 'mkdir-child', 'upload-here', 'rename', 'copy-path', 'delete']);
  });

  it('offers blank-area actions when right clicking empty space', () => {
    expect(fileMenuActions()).toEqual(['mkdir', 'upload', 'refresh', 'toggle-hidden']);
  });

  it('wires row and blank-area context menus with pickers for upload and download', () => {
    const source = read('./components/FilePanel.tsx');
    expect(source).toContain('onContextMenu={(event) => showMenu(event, entry)}');
    expect(source).toContain('onContextMenu={(event) => showMenu(event)}');
    expect(source).toContain("backend.pickFile('选择要上传的文件')");
    expect(source).toContain('backend.pickSavePath(');
    expect(source).toContain('ClipboardSetText');
    expect(source).toContain('menu-dismiss');
  });
});

describe('single horizontal scroll affordance per panel', () => {
  it('keeps only the pill bar in the file panel by hiding the native horizontal scrollbar', () => {
    const files = read('./file-table.css');
    expect(files).toMatch(/\.file-table::-webkit-scrollbar:horizontal \{[^}]*display: none/);
    expect(read('./components/FilePanel.tsx')).toContain('<HorizontalScrollbar target={fileTable}');
  });

  it('removes the dead horizontal bar and overflow rules from the resource panel', () => {
    const resources = read('./components/ResourcePanel.tsx');
    expect(resources).not.toContain('HorizontalScrollbar');
    expect(resources).toMatch(/\.resource-list \{[^}]*overflow-x: hidden/);
    const border = read('./border-clean.css');
    expect(border).not.toContain('.resource-list .resource-card');
    expect(border).not.toMatch(/\.resource-list[^{]*\{[^}]*max-content/);
  });
});
