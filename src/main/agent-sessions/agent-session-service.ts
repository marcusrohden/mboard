import type { AgentSession, AgentSessionsSnapshot } from '../../domain';
import type { AgentSessions } from '../ports';
import type { AgentSessionMonitor } from './agent-session-monitor';
import type { AgentSessionStopper } from './agent-session-stopper';
import type { HerdrPaneCloser } from './herdr-pane-closer';

export const SessionMessage = {
  ended: 'That session has already ended.',
  restarted: 'That session now runs as another process. Look at it again before stopping it.',
};

/**
 * The Agents view's service (ADR 0022): the monitor's snapshots, and stopping a session it shows, then closing the
 * Herdr pane it ran in once it has ended (ADR 0071). A session is always looked up by key in the monitor's own
 * picture, so the pid signalled is the one main read, never one the renderer sent; the renderer's pid only has to match
 * it.
 */
export class AgentSessionService implements AgentSessions {
  readonly #monitor: AgentSessionMonitor;
  readonly #stopper: AgentSessionStopper;
  readonly #panes: Pick<HerdrPaneCloser, 'paneOf' | 'closeOnceEnded'> | null;

  constructor(parts: {
    monitor: AgentSessionMonitor;
    stopper: AgentSessionStopper;
    /** Closes the Herdr pane a stopped session ran in; none when not given. */
    panes?: Pick<HerdrPaneCloser, 'paneOf' | 'closeOnceEnded'>;
  }) {
    this.#monitor = parts.monitor;
    this.#stopper = parts.stopper;
    this.#panes = parts.panes ?? null;
  }

  snapshot(): AgentSessionsSnapshot {
    return this.#monitor.snapshot();
  }

  onChange(listener: (snapshot: AgentSessionsSnapshot) => void): () => void {
    return this.#monitor.onChange(listener);
  }

  watch(): Promise<AgentSessionsSnapshot> {
    return this.#monitor.watch();
  }

  unwatch(): void {
    this.#monitor.unwatch();
  }

  /**
   * Stops the session, and once its process has ended closes the Herdr pane that process ran in, in the background, so
   * the stop resolves as soon as the signal is sent. A stop that fails closes nothing.
   */
  async stop(key: string, pid: number, force: boolean): Promise<void> {
    const session = this.#find(key);
    if (session.record.pid !== pid) throw new Error(SessionMessage.restarted);
    const { sessionId } = session.record;
    const paneId = this.#panes === null ? null : await this.#panes.paneOf(sessionId, pid);
    await this.#stopper.stop(session.record, force);
    this.#monitor.poll().catch((error: unknown) => console.error('mboard could not read the agent sessions:', error));
    if (paneId !== null) void this.#panes?.closeOnceEnded({ paneId, pid });
  }

  close(): void {
    this.#monitor.unwatch();
  }

  #find(key: string): AgentSession {
    const session = this.#monitor.session(key);
    if (session === undefined) throw new Error(SessionMessage.ended);
    return session;
  }
}
