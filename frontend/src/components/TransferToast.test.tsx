import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { TransferToast } from './TransferToast';

const noop = () => undefined;

describe('TransferToast', () => {
  it('shows the saved state with a reveal action when a path exists', () => {
    const html = renderToStaticMarkup(<TransferToast transfer={{ phase: 'done', fileName: 'report.txt', savedPath: '/tmp/report.txt' }} onReveal={noop} onClose={noop} />);
    expect(html).toContain('report.txt');
    expect(html).toContain('已保存');
    expect(html).toContain('transfer-toast-action');
    expect(html).toContain('显示');
    expect(html).not.toContain('transfer-toast-progress');
  });

  it('omits the reveal action without a saved path', () => {
    const html = renderToStaticMarkup(<TransferToast transfer={{ phase: 'done', fileName: 'report.txt' }} onReveal={noop} onClose={noop} />);
    expect(html).toContain('已保存');
    expect(html).not.toContain('transfer-toast-action');
  });

  it('renders receiving progress with a clamped percent and progress track', () => {
    const html = renderToStaticMarkup(<TransferToast transfer={{ phase: 'receiving', fileName: 'big.zip', percent: 140 }} onReveal={noop} onClose={noop} />);
    expect(html).toContain('正在接收 · 100%');
    expect(html).toContain('transfer-toast-progress');
    expect(html).toContain('width:100%');
    const low = renderToStaticMarkup(<TransferToast transfer={{ phase: 'receiving', fileName: 'big.zip', percent: -5 }} onReveal={noop} onClose={noop} />);
    expect(low).toContain('正在接收 · 0%');
  });

  it('falls back to an indeterminate track when percent is unknown', () => {
    const html = renderToStaticMarkup(<TransferToast transfer={{ phase: 'receiving', fileName: 'big.zip' }} onReveal={noop} onClose={noop} />);
    expect(html).toContain('正在接收…');
    expect(html).toContain('indeterminate');
  });

  it('surfaces error messages and keeps the close affordance', () => {
    const html = renderToStaticMarkup(<TransferToast transfer={{ phase: 'error', fileName: 'ZMODEM 传输', message: '校验失败' }} onReveal={noop} onClose={noop} />);
    expect(html).toContain('校验失败');
    expect(html).toContain('transfer-toast error');
    expect(html).toContain('关闭传输提示');
    expect(html).not.toContain('transfer-toast-progress');
  });
});
