import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLatestLoadState, runLatestLoad, startResourceSampler } from './appRuntime';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => { resolve = resolvePromise; reject = rejectPromise; });
  return { promise, resolve, reject };
}

describe('latest state loading', () => {
  it('commits only the newest response and tracks the real pending count', async () => {
    const state = createLatestLoadState();
    const first = deferred<string>();
    const second = deferred<string>();
    const values: string[] = [];
    const pending: number[] = [];
    const settled = vi.fn();
    const handlers = {
      onPending: (count: number) => pending.push(count),
      onValue: (value: string) => values.push(value),
      onError: (reason: unknown) => { throw reason; },
      onSettled: settled,
    };

    const firstRun = runLatestLoad(state, () => first.promise, handlers);
    const secondRun = runLatestLoad(state, () => second.promise, handlers);
    expect(pending).toEqual([1, 2]);

    second.resolve('new');
    await secondRun;
    expect(values).toEqual(['new']);
    expect(pending).toEqual([1, 2, 1]);
    expect(settled).toHaveBeenCalledTimes(1);

    first.resolve('old');
    await firstRun;
    expect(values).toEqual(['new']);
    expect(pending).toEqual([1, 2, 1, 0]);
    expect(settled).toHaveBeenCalledTimes(1);
  });
});

describe('resource sampling', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('window', {
      setInterval: (handler: () => void, timeout: number) => globalThis.setInterval(handler, timeout),
      clearInterval: (timer: ReturnType<typeof globalThis.setInterval>) => globalThis.clearInterval(timer),
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('does not start another sample while one is in flight', async () => {
    const first = deferred<string>();
    const sample = vi.fn().mockImplementationOnce(() => first.promise).mockResolvedValue('next');
    const onValue = vi.fn();
    const stop = startResourceSampler({ intervalMs: 1000, sample, onValue });

    expect(sample).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5000);
    expect(sample).toHaveBeenCalledTimes(1);

    first.resolve('done');
    await vi.advanceTimersByTimeAsync(0);
    expect(onValue).toHaveBeenCalledWith('done');
    await vi.advanceTimersByTimeAsync(1000);
    expect(sample).toHaveBeenCalledTimes(2);
    stop();
  });
});
