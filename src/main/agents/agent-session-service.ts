import type { AgentSession, AgentSessionOpened, AgentSessionsSnapshot } from '../../domain';
import type { AgentSessions } from '../ports';
import type { AgentSessionMonitor } from './agent-session-monitor';
import type { AgentSessionOpener } from './agent-session-opener';
import type { AgentSessionStopper } from './agent-session-stopper';

export const SessionMessage = {
  gone: "That session isn't in view any more.",
  ended: 'That session has already ended.',
  restarted: 'That session now runs as another process. Look at it again before stopping it.',
};

/**
 * The Agents view's service (ADR 0022): the monitor's snapshots, and stopping or opening a session it shows. A
 * session is always looked up by key in the monitor's own picture, so the pid signalled is the one main read, never
 * one the renderer sent; the renderer's pid only has to match it.
 */
export class AgentSessionService implements AgentSessions {
  readonly #monitor: AgentSessionMonitor;
  readonly #stopper: AgentSessionStopper;
  readonly #opener: AgentSessionOpener;

  constructor(parts: { monitor: AgentSessionMonitor; stopper: AgentSessionStopper; opener: AgentSessionOpener }) {
    this.#monitor = parts.monitor;
    this.#stopper = parts.stopper;
    this.#opener = parts.opener;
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
    if (session.state === 'ended' || !session.record.alive) throw new Error(SessionMessage.ended);
    if (session.record.pid !== pid) throw new Error(SessionMessage.restarted);
    await this.#stopper.stop(session.record, force);
    this.#monitor.poll().catch((error: unknown) => console.error('mboard could not read the agent sessions:', error));
  }

  async open(key: string): Promise<AgentSessionOpened> {
    return this.#opener.open(this.#find(key));
  }

  close(): void {
    this.#monitor.unwatch();
  }

  #find(key: string): AgentSession {
    const session = this.#monitor.session(key);
    if (session === undefined) throw new Error(SessionMessage.gone);
    return session;
  }
}
