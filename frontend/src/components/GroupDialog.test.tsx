import { Children, isValidElement, type ComponentProps, type ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { backend } from '../backend';
import { AppDialogs, type AppDialogsProps } from './AppDialogs';
import { GroupDialog, submitGroupName } from './MiscDialogs';

afterEach(() => vi.restoreAllMocks());

describe('group draft submission', () => {
  it('keeps the dialog open with its draft when the app save handler fails', async () => {
    vi.spyOn(backend, 'saveGroup').mockRejectedValueOnce(new Error('写库失败'));
    const loadState = vi.fn(async () => undefined);
    const notify = vi.fn();
    const onClose = vi.fn();
    const props = {
      snapshot: { profiles: [], groups: [], sessions: [] },
      groupEditor: { parentId: 'root' },
      promptQueue: [],
      loadState,
      notify,
    } as unknown as AppDialogsProps;
    const tree = AppDialogs(props);
    const dialog = Children.toArray(tree.props.children).find((child): child is ReactElement<ComponentProps<typeof GroupDialog>> => (
      isValidElement(child) && child.type === GroupDialog
    ));
    expect(dialog).toBeDefined();

    await expect(submitGroupName('  草稿分组  ', dialog!.props.onSave, onClose)).rejects.toThrow('写库失败');
    expect(onClose).not.toHaveBeenCalled();
    expect(loadState).not.toHaveBeenCalled();
    expect(backend.saveGroup).toHaveBeenCalledWith(expect.objectContaining({ name: '草稿分组', parentId: 'root' }));
    expect(notify).toHaveBeenCalledWith('保存分组失败：写库失败', 'error');
  });
});
