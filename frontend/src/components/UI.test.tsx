import { afterEach, describe, expect, it, vi } from 'vitest';
import { createModalStack } from './UI';

const keyEvent = (key: string, shiftKey = false) => ({
  key, shiftKey, preventDefault: vi.fn(), stopPropagation: vi.fn(),
}) as unknown as KeyboardEvent;

const panelWith = (items: HTMLElement[]) => ({
  current: { querySelectorAll: () => items } as unknown as HTMLDivElement,
});

afterEach(() => vi.unstubAllGlobals());

describe('modal stack', () => {
  it('handles Escape only for the top modal until it is removed', () => {
    const stack = createModalStack();
    const bottom = { close: vi.fn(), panel: panelWith([]) };
    const top = { close: vi.fn(), panel: panelWith([]) };
    stack.register(bottom);
    const removeTop = stack.register(top);

    stack.handleKeydown(keyEvent('Escape'));
    expect(top.close).toHaveBeenCalledTimes(1);
    expect(bottom.close).not.toHaveBeenCalled();

    removeTop();
    stack.handleKeydown(keyEvent('Escape'));
    expect(bottom.close).toHaveBeenCalledTimes(1);
  });

  it('cycles Tab only within the top modal', () => {
    const stack = createModalStack();
    const bottomFirst = { focus: vi.fn() } as unknown as HTMLElement;
    const bottomLast = { focus: vi.fn() } as unknown as HTMLElement;
    const topFirst = { focus: vi.fn() } as unknown as HTMLElement;
    const topLast = { focus: vi.fn() } as unknown as HTMLElement;
    stack.register({ close: vi.fn(), panel: panelWith([bottomFirst, bottomLast]) });
    stack.register({ close: vi.fn(), panel: panelWith([topFirst, topLast]) });
    vi.stubGlobal('document', { activeElement: topLast });

    stack.handleKeydown(keyEvent('Tab'));

    expect(topFirst.focus).toHaveBeenCalledTimes(1);
    expect(bottomFirst.focus).not.toHaveBeenCalled();
    expect(bottomLast.focus).not.toHaveBeenCalled();
  });
});
