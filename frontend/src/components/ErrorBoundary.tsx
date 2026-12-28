import { Component, type ErrorInfo, type ReactNode } from 'react';

type Props = { children: ReactNode; onReset?: () => void };
type State = { error?: Error };

/**
 * Last line of defense: an uncaught render error used to unmount the whole
 * React tree and leave a white window (for example after a malformed native
 * file-drop payload). Show a recoverable card instead of a white screen.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = {};

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('LucasTerm UI error:', error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return <div className="error-boundary" role="alert">
      <h2>界面出现异常</h2>
      <p>{this.state.error.message || String(this.state.error)}</p>
      <p>会话与文件未受影响。点击重试恢复界面；若反复出现，请重启应用。</p>
      <button className="button primary" onClick={() => { this.setState({}); this.props.onReset?.(); }}>重试</button>
    </div>;
  }
}
