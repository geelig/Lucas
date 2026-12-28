import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ErrorBoundary } from './ErrorBoundary';

function Boom(): never {
  throw new Error('drop payload exploded');
}

describe('ErrorBoundary', () => {
  it('renders children while healthy', () => {
    const html = renderToStaticMarkup(<ErrorBoundary><span>terminal</span></ErrorBoundary>);
    expect(html).toContain('terminal');
    expect(html).not.toContain('界面出现异常');
  });

  it('derives a recoverable state from a render crash instead of unmounting', () => {
    const state = ErrorBoundary.getDerivedStateFromError(new Error('drop payload exploded'));
    expect(state.error?.message).toBe('drop payload exploded');
    const boundary = new ErrorBoundary({ children: null });
    boundary.state = state;
    const html = renderToStaticMarkup(boundary.render() as React.ReactElement);
    expect(html).toContain('界面出现异常');
    expect(html).toContain('drop payload exploded');
    expect(html).toContain('重试');
  });

  it('keeps the crash type importable for the app root', () => {
    expect(() => renderToStaticMarkup(<Boom />)).toThrow('drop payload exploded');
  });
});
