import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { AgentSession } from '../../shared/contract';
import { workingFolder } from '../../domain';
import { getMboardApi } from '../mboard-api';
import { useToasts } from '../notices/ToastProvider';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import type { StopProgress } from './AgentSessionCard';
import { OPENED_MESSAGES, sessionName, shortenPath } from './agent-session-text';

/** How long after SIGTERM a session that is still running is offered a force stop. */
export const FORCE_STOP_AFTER_MS = 5000;

interface PendingStop {
  key: string;
  pid: number;
  force: boolean;
}

interface StopInProgress {
  pid: number;
  progress: Exclude<StopProgress, 'none'>;
}

/** Opening and stopping agent sessions, the same from a card in the grid and from an agent's details above its chat. */
export interface AgentSessionActions {
  stopProgressOf(session: AgentSession): StopProgress;
  isOpening(key: string): boolean;
  open(key: string): void;
  /**
   * Brings a terminal session's Herdr pane forward without a word, for a click on it or one of its subagents
   * (`key` is then the subagent's). A Claude app session, or one Herdr doesn't host, is left alone.
   */
  reveal(key: string): void;
  /** Runs `/clear` in a Herdr session, which starts its context afresh, and says how it went. */
  clearContext(session: AgentSession): void;
  isClearing(key: string): boolean;
  /** Asks first, in the dialog `confirmation` renders. */
  requestStop(session: AgentSession, force: boolean): void;
  /** The stop confirmation while one is asked, else nothing. Render it once in the view. */
  confirmation: ReactNode;
}

/**
 * The Agents view's actions on its sessions (ADR 0022). Stop asks first, then sends SIGTERM; a session still
 * running five seconds later is offered a force stop, which asks again. A stop or a question about one is
 * forgotten once its session ends or runs as another process.
 */
export function useAgentSessionActions(sessions: readonly AgentSession[] | undefined): AgentSessionActions {
  const notify = useToasts();
  const [confirming, setConfirming] = useState<PendingStop | null>(null);
  const [stops, setStops] = useState<ReadonlyMap<string, StopInProgress>>(new Map());
  const [opening, setOpening] = useState<ReadonlySet<string>>(new Set());
  const [clearing, setClearing] = useState<ReadonlySet<string>>(new Set());

  const forceTimers = useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const timers = forceTimers.current;
    return () => {
      for (const timer of timers) clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    if (sessions === undefined) return;
    const running = new Map(sessions.map((session) => [session.key, session.record.pid]));
    setStops((current) => {
      const kept = [...current].filter(([key, stop]) => running.get(key) === stop.pid);
      return kept.length === current.size ? current : new Map(kept);
    });
    setConfirming((current) => (current === null || running.get(current.key) === current.pid ? current : null));
  }, [sessions]);

  function setStop(key: string, stop: StopInProgress | null): void {
    setStops((current) => {
      const next = new Map(current);
      if (stop === null) next.delete(key);
      else next.set(key, stop);
      return next;
    });
  }

  async function stop({ key, pid, force }: PendingStop): Promise<void> {
    setConfirming(null);
    setStop(key, { pid, progress: 'stopping' });
    try {
      await getMboardApi().stopAgentSession(key, pid, force);
      const timer = setTimeout(() => {
        forceTimers.current.delete(timer);
        setStops((current) => {
          const entry = current.get(key);
          if (entry?.pid !== pid || entry.progress !== 'stopping') return current;
          return new Map(current).set(key, { pid, progress: 'forceable' });
        });
      }, FORCE_STOP_AFTER_MS);
      forceTimers.current.add(timer);
    } catch (error) {
      setStop(key, null);
      notify(error instanceof Error ? error.message : String(error));
    }
  }

  async function open(key: string): Promise<void> {
    setOpening((current) => new Set(current).add(key));
    try {
      notify(OPENED_MESSAGES[await getMboardApi().openAgentSession(key)]);
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error));
    } finally {
      setOpening((current) => {
        const next = new Set(current);
        next.delete(key);
        return next;
      });
    }
  }

  async function clearContext(session: AgentSession): Promise<void> {
    if (clearing.has(session.key)) return;
    setClearing((current) => new Set(current).add(session.key));
    try {
      await getMboardApi().commandAgentChat(session.key, 'clear');
      notify(`Cleared the context of ${sessionName(session)}.`);
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error));
    } finally {
      setClearing((current) => {
        const next = new Set(current);
        next.delete(session.key);
        return next;
      });
    }
  }

  function reveal(key: string): void {
    const session = sessions?.find((candidate) => key === candidate.key || key.startsWith(`${candidate.key}/`));
    if (session?.record.entrypoint !== 'cli' || opening.has(session.key)) return;
    getMboardApi()
      .openAgentSession(session.key)
      .catch(() => undefined);
  }

  const confirmed = confirming === null ? undefined : sessions?.find((session) => session.key === confirming.key);
  return {
    stopProgressOf(session) {
      const entry = stops.get(session.key);
      return entry !== undefined && entry.pid === session.record.pid ? entry.progress : 'none';
    },
    isOpening: (key) => opening.has(key),
    open: (key) => void open(key),
    reveal,
    clearContext: (session) => void clearContext(session),
    isClearing: (key) => clearing.has(key),
    requestStop: (session, force) => setConfirming({ key: session.key, pid: session.record.pid, force }),
    confirmation:
      confirming !== null && confirmed !== undefined ? (
        <ConfirmDialog
          title={`${confirming.force ? 'Force stop' : 'Stop'} ${sessionName(confirmed)}?`}
          message={stopMessage(confirmed, confirming.force)}
          confirmLabel={confirming.force ? 'Force stop' : 'Stop'}
          onConfirm={() => void stop(confirming)}
          onCancel={() => setConfirming(null)}
        />
      ) : null,
  };
}

function stopMessage(session: AgentSession, force: boolean): string {
  const which = `Process ${session.record.pid}, in ${shortenPath(workingFolder(session)) || 'an unknown folder'}.`;
  if (force) return `${which} It ends at once, so Claude Code can't save or clean up.`;
  const owner =
    session.record.entrypoint === 'claude-desktop'
      ? ' The Claude app owns this process, and may start it again or show an error.'
      : '';
  return `${which} Claude Code exits, and whatever it is doing stops.${owner}`;
}
