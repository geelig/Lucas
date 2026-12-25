import { describe, expect, it } from 'vitest';
import { shouldFollowDirectory, shouldSyncFileDirectory } from './fileFollow';

describe('file directory following', () => {
  it('loads the current directory immediately when enabled', () => {
    expect(shouldFollowDirectory({ sessionId: 'a', cwd: '/tmp', followCwd: false }, { sessionId: 'a', cwd: '/tmp', followCwd: true })).toBe(true);
  });
  it('follows later directory changes but not session switches or repeated state', () => {
    expect(shouldFollowDirectory({ sessionId: 'a', cwd: '/tmp', followCwd: true }, { sessionId: 'a', cwd: '/var', followCwd: true })).toBe(true);
    expect(shouldFollowDirectory({ sessionId: 'a', cwd: '/tmp', followCwd: true }, { sessionId: 'b', cwd: '/tmp', followCwd: true })).toBe(false);
    expect(shouldFollowDirectory({ sessionId: 'a', cwd: '/tmp', followCwd: true }, { sessionId: 'a', cwd: '/tmp', followCwd: true })).toBe(false);
  });
});

describe('file directory resynchronization', () => {
  it('recovers when the panel is stale even if an earlier transition was missed', () => {
    expect(shouldSyncFileDirectory('/app/www/html/trace', '/root', true)).toBe(true);
    expect(shouldSyncFileDirectory('/app/www/html/trace', '/app/www/html/trace', true)).toBe(false);
    expect(shouldSyncFileDirectory('/app', '/root', false)).toBe(false);
  });
});
