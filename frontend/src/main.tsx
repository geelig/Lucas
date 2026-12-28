import React from 'react';
import ReactDOM from 'react-dom/client';
import '@xterm/xterm/css/xterm.css';
import './styles.css';
import './refinements.css';
import './reference.css';
import './terminal-unified.css';
import './layout-refine.css';
import './modern-ui.css';
import './drag-fix.css';
import './metadata-lower.css';
import './layout-hardfix.css';
import './border-clean.css';
import './panel-dock.css';
import './polish.css';
import './file-table.css';
import './apple-design.css';
import './stately.css';
import './apple-layout.css';
import './windterm.css';
import App from './App';
import { ErrorBoundary } from './components/ErrorBoundary';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>,
);
