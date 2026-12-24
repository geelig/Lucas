import { useEffect, type Dispatch, type SetStateAction } from 'react';
import { onCwd, onPrompt, onSessionState, onTransfer, type TransferUpdate } from '../backend';
import type { PromptRequest, Session, Snapshot, Transfer } from '../types';

interface BackendEventsOptions {
  setSnapshot: Dispatch<SetStateAction<Snapshot>>;
  setTransfers: Dispatch<SetStateAction<Transfer[]>>;
  setPromptQueue: Dispatch<SetStateAction<PromptRequest[]>>;
}

export function mergeTransfer(previous: Transfer | undefined, incoming: TransferUpdate): Transfer {
  return {
    sessionId: '', name: '', transferred: 0, total: 0, error: '',
    ...previous,
    ...incoming,
  };
}

/**
 * Subscribes to the Wails backend events exactly once: session state, transfer
 * progress, interactive prompts and working-directory updates.
 */
export function useBackendEvents({ setSnapshot, setTransfers, setPromptQueue }: BackendEventsOptions) {
  useEffect(() => onSessionState((incoming) => {
    if (!incoming.id) return;
    setSnapshot((current) => {
      const existing = current.sessions.find((item) => item.id === incoming.id);
      if (!existing) return { ...current, sessions: [...current.sessions, incoming] };
      const merged: Session = {
        ...existing,
        state: incoming.state || existing.state,
        message: incoming.message || (incoming.state === 'connected' ? '' : existing.message),
        exitCode: incoming.exitCode ?? existing.exitCode,
      };
      return { ...current, sessions: current.sessions.map((item) => item.id === incoming.id ? merged : item) };
    });
  }), []);

  useEffect(() => onTransfer((incoming) => {
    if (!incoming.id) return;
    setTransfers((current) => {
      const previous = current.find((item) => item.id === incoming.id);
      return [...current.filter((item) => item.id !== incoming.id), mergeTransfer(previous, incoming)].slice(-40);
    });
  }), []);

  useEffect(() => onPrompt((incoming) => {
    if (!incoming.id) return;
    setPromptQueue((current) => [...current.filter((item) => item.id !== incoming.id), incoming]);
  }), []);

  useEffect(() => onCwd((id, cwd) => {
    setSnapshot((current) => ({ ...current, sessions: current.sessions.map((session) => session.id === id ? { ...session, cwd } : session) }));
  }), []);
}
