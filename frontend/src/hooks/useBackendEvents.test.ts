import { describe, expect, it } from 'vitest';
import { normalizeTransfer, normalizeTransferUpdate } from '../backend';
import { mergeTransfer } from './useBackendEvents';

describe('transfer event merging', () => {
  it('retains metadata and counters through sparse progress and completion events', () => {
    const initial = normalizeTransfer({
      id: 't1', sessionId: 's1', name: 'report.txt', direction: 'download', transferred: 0, total: 0,
    });
    const progress = mergeTransfer(initial, normalizeTransferUpdate({ id: 't1', done: 5, total: 10 }));
    expect(progress).toMatchObject({
      id: 't1', sessionId: 's1', name: 'report.txt', direction: 'download', transferred: 5, total: 10, state: 'running',
    });

    const finished = mergeTransfer(progress, normalizeTransferUpdate({ id: 't1', finished: true }));
    expect(finished).toEqual({ ...progress, state: 'done' });
  });

  it('accepts explicit zero counters instead of treating them as missing', () => {
    const previous = normalizeTransfer({ id: 't1', done: 5, total: 10 });
    const next = mergeTransfer(previous, normalizeTransferUpdate({ id: 't1', done: 0, total: 0 }));
    expect(next).toMatchObject({ transferred: 0, total: 0 });
  });
});
