import type { AgentSession, AgentSessionsSnapshot } from '../../domain';
import type { AgentSessions } from '../ports';
import type { AgentSessionMonitor } from './agent-session-monitor';
import type { AgentSessionStopper } from './agent-session-stopper';

export const SessionMessage = {
  ended: 'That session has already ended.',
  restarted: 'That session now runs as another process. Look at it again before stopping it.',
};

/**
 * The Agents view's service (ADR 0022): the monitor's snapshots, and stopping a session it shows. A
 * session is always looked up by key in the monitor's own picture, so the pid signalled is the one main read, never
 * one the renderer sent; the renderer's pid only has to match it.
 */
export class AgentSessionService implements AgentSessions {
  readonly #monitor: AgentSessionMonitor;
  readonly #stopper: AgentSessionStopper;

  constructor(parts: { monitor: AgentSessionMonitor; stopper: AgentSessionStopper }) {
    this.#monitor = parts.monitor;
    this.#stopper = parts.stopper;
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

  async stop(key: string, pid: number, force: boolean): Promise<void> {
    const session = this.#find(key);
    if (session.record.pid !== pid) throw new Error(SessionMessage.restarted);
    await this.#stopper.stop(session.record, force);
    this.#monitor.poll().catch((error: unknown) => console.error('mboard could not read the agent sessions:', error));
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
