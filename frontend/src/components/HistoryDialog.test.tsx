import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { HistoryDialog } from './HistoryDialog';

vi.mock('../commandHistory', () => ({
  listHistory: () => [{ id: 'invalid', command: 'ls', time: 1e100, sessionName: 'local' }],
  clearHistory: vi.fn(),
}));

describe('history date rendering', () => {
  it('does not throw RangeError for an invalid legacy timestamp', () => {
    let html = '';
    expect(() => { html = renderToStaticMarkup(<HistoryDialog onSend={() => undefined} onClose={() => undefined} />); }).not.toThrow();
    expect(html).toContain('时间未知');
  });
});
