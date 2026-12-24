import { describe, expect, it, vi } from 'vitest';
import type { Session } from '../types';
import { connectedCommandTargets, withoutSuccessfulTargets } from './CommandDialog';
import { sendCommandIndividually } from './AppDialogs';

const session = (id: string, state: Session['state']): Session => ({ id, profileId: id, name: id, protocol: 'ssh', state });

describe('command target reconciliation', () => {
  it('uses only currently connected targets and removes successes before a retry', () => {
    const selected = new Set(['offline', 'one', 'two']);
    const ids = connectedCommandTargets(selected, [session('one', 'connected'), session('two', 'connected')]);
    expect(ids).toEqual(['one', 'two']);

    const retry = withoutSuccessfulTargets(new Set(ids), ['one']);
    expect([...retry]).toEqual(['two']);
  });

  it('returns per-session results for a partial batch failure', async () => {
    const write = vi.fn(async (id: string) => {
      if (id === 'two') throw new Error('会话已断开');
    });

    const result = await sendCommandIndividually('uptime', ['one', 'two'], { enabled: false, rules: '' }, write);

    expect(result).toEqual({
      succeeded: ['one'],
      failed: [{ id: 'two', error: '会话已断开' }],
    });
    expect(write).toHaveBeenCalledTimes(2);
  });
});
