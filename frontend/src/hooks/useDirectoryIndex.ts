import { useEffect } from 'react';
import type { Session } from '../types';
import { backend } from '../backend';
import { terminalDirectoryIndex } from '../terminalDirectoryIndex';

const supported = (session: Session) => session.protocol === 'local' || session.protocol === 'ssh' || session.protocol === 'ftp';

/**
 * Keeps a fresh cwd listing per session so the terminal can color plain ls
 * output with real file types (directories, executables, archives...). One
 * shared poller; when the file panel is open on the same directory its own
 * listings feed the index too, so this poll stays a cheap no-op refresh.
 */
export function useDirectoryIndex(sessions: Session[]) {
  const key = sessions.filter(supported).map((session) => [session.id, session.state, session.cwd || ''].join('\u0000')).join('\u0001');
  useEffect(() => {
    if (!backend.isDesktop()) return;
    const targets = sessions.filter((session) => supported(session) && session.state === 'connected');
    const ids = new Set(targets.map((session) => session.id));
    for (const session of sessions) if (!ids.has(session.id)) terminalDirectoryIndex.remove(session.id);
    if (!targets.length) return;
    let stopped = false;
    let pending = false;
    const refresh = async () => {
      if (stopped || pending || document.hidden) return;
      pending = true;
      try {
        for (const session of targets) {
          if (stopped) return;
          try {
            const cwd = await backend.refreshSessionCwd(session.id);
            if (stopped || !cwd) continue;
            const result = await backend.listFiles(session.id, cwd);
            if (!stopped) terminalDirectoryIndex.set(session.id, result.path, result.entries);
          } catch { /* A closing session recovers on the next tick. */ }
        }
      } finally { pending = false; }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 2000);
    const wake = () => void refresh();
    window.addEventListener('focus', wake);
    return () => { stopped = true; window.clearInterval(timer); window.removeEventListener('focus', wake); };
  }, [key]);
}
