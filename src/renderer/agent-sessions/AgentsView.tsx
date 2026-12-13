import { useEffect, useRef, useState } from 'react';
import type { AgentSession } from '../../shared/contract';
import { getMboardApi } from '../mboard-api';
import { useToasts } from '../notices/ToastProvider';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { AgentSessionCard, type StopProgress } from './AgentSessionCard';
import { OPENED_MESSAGES, sessionName, shortenPath } from './agent-session-text';
import { useAgentSessions } from './use-agent-sessions';
import styles from './AgentsView.module.css';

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

/**
 * The Agents view: a card for every Claude Code session running on this Mac, with its subagents, in place of the
 * board (ADR 0022). Working sessions come first. A session's name opens it where it lives. Stop asks first, then
 * sends SIGTERM; a session still running five seconds later is offered a force stop, which asks again.
 */
export function AgentsView() {
  const snapshot = useAgentSessions();
  const notify = useToasts();
  const [confirming, setConfirming] = useState<PendingStop | null>(null);
  const [stops, setStops] = useState<ReadonlyMap<string, StopInProgress>>(new Map());
  const [opening, setOpening] = useState<ReadonlySet<string>>(new Set());

  const forceTimers = useRef(new Set<ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const timers = forceTimers.current;
    return () => {
      for (const timer of timers) clearTimeout(timer);
    };
  }, []);

  const sessions = snapshot?.sessions;
  useEffect(() => {
    if (sessions === undefined) return;
    const running = new Map(
      sessions.filter((session) => session.state !== 'ended').map((session) => [session.key, session.record.pid]),
    );
    setStops((current) => {
      const kept = [...current].filter(([key, stop]) => running.get(key) === stop.pid);
      return kept.length === current.size ? current : new Map(kept);
    });
    setConfirming((current) => (current === null || running.get(current.key) === current.pid ? current : null));
  }, [sessions]);

  function stopProgressOf(session: AgentSession): StopProgress {
    const stop = stops.get(session.key);
    return stop !== undefined && stop.pid === session.record.pid ? stop.progress : 'none';
  }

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

  if (snapshot === null) {
    return (
      <p role="status" className={styles.loading}>
        Looking for agent sessions…
      </p>
    );
  }

  const confirmed =
    confirming === null ? undefined : snapshot.sessions.find((session) => session.key === confirming.key);
  return (
    <div className={styles.view}>
      {snapshot.sessions.length === 0 ? (
        <p className={styles.empty}>
          No Claude Code sessions are running on this Mac. Sessions in the cloud, on the web or on your phone don&apos;t
          show here.
        </p>
      ) : (
        <div className={styles.grid}>
          {snapshot.sessions.map((session) => (
            <AgentSessionCard
              key={session.key}
              session={session}
              now={snapshot.now}
              stopProgress={stopProgressOf(session)}
              isOpening={opening.has(session.key)}
              onOpen={() => void open(session.key)}
              onStop={(force) => setConfirming({ key: session.key, pid: session.record.pid, force })}
            />
          ))}
        </div>
      )}
      {confirming !== null && confirmed !== undefined && (
        <ConfirmDialog
          title={`${confirming.force ? 'Force stop' : 'Stop'} ${sessionName(confirmed)}?`}
          message={stopMessage(confirmed, confirming.force)}
          confirmLabel={confirming.force ? 'Force stop' : 'Stop'}
          onConfirm={() => void stop(confirming)}
          onCancel={() => setConfirming(null)}
        />
      )}
    </div>
  );
}

function stopMessage(session: AgentSession, force: boolean): string {
  const which = `Process ${session.record.pid}, in ${shortenPath(session.record.cwd) || 'an unknown folder'}.`;
  if (force) return `${which} It ends at once, so Claude Code can't save or clean up.`;
  const owner =
    session.record.entrypoint === 'claude-desktop'
      ? ' The Claude app owns this process, and may start it again or show an error.'
      : '';
  return `${which} Claude Code exits, and whatever it is doing stops.${owner}`;
}
