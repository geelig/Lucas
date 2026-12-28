import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (name: string) => readFileSync(new URL(name, import.meta.url), 'utf8');
const tabs = read('./hooks/useSessionTabs.ts');
const workspace = read('./components/Workspace.tsx');
const view = read('./components/TerminalView.tsx');
const backend = read('./backend.ts');

describe('reconnect re-dials the same session instead of opening a new tab', () => {
  it('routes the disconnected card to the in-place reconnect callback', () => {
    expect(workspace).toContain('onReconnect={(size) => props.onReconnect(session.id, size)}');
    expect(workspace).not.toContain('onReconnect={() => { if (profile) props.onOpen(profile); }}');
    expect(view).toContain('onClick={() => onReconnect(');
  });

  it('calls the backend reconnect API with the existing session id', () => {
    expect(backend).toContain('App.ReconnectSession(id, cols, rows)');
    expect(tabs).toContain('await backend.reconnectSession(sessionId, profile, size?.cols, size?.rows)');
  });

  it('never appends a new tab or session while reconnecting', () => {
    const body = tabs.slice(tabs.indexOf('const reconnectSession'), tabs.indexOf('const connectEdited'));
    expect(body).not.toContain('addSessionTab');
    expect(body).not.toContain('openSession(');
    expect(body).not.toContain('setTabs');
    expect(body).toContain("state: 'connecting'");
    expect(body).toContain('id: sessionId');
  });

  it('marks a failed reconnect as error on the same session and stays retryable', () => {
    const body = tabs.slice(tabs.indexOf('const reconnectSession'), tabs.indexOf('const connectEdited'));
    expect(body).toContain("state: 'error', message: errorText(reason)");
    expect(body).toContain('openingProfiles.current.delete(key)');
  });
});
