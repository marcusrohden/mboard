import type { HerdrAgentStatus } from '../../domain';
import { HerdrCommandError } from './herdr';

/** The few Herdr commands closing an agent's pane needs. */
export interface HerdrPanes {
  list(options?: {
    timeoutMs?: number;
  }): Promise<{ paneId: string; sessionId: string | null; status: HerdrAgentStatus }[]>;
  /** The processes in a pane's foreground, or `null` once the pane is gone. */
  foregroundProcesses(paneId: string): Promise<{ pid: number; name: string }[] | null>;
  closePane(paneId: string): Promise<void>;
}

/** How `HerdrPaneCloser` reaches Herdr and the processes, and how long it waits. Timings are in milliseconds. */
export interface HerdrPaneCloserOptions {
  herdr: HerdrPanes;
  /** Whether a process with this pid still exists. */
  exists(pid: number): boolean;
  /** How long to wait for the stopped session's process to end before leaving its pane open. */
  exitWaitMs?: number;
  /** How often to look whether it has ended. */
  exitStepMs?: number;
  /** How long to wait on Herdr's list of agents when finding the pane. */
  listTimeoutMs?: number;
}

const DEFAULTS = { exitWaitMs: 10_000, exitStepMs: 250, listTimeoutMs: 2_000 };
/** The name Claude Code runs as, which marks a pane that runs an agent again. */
const AGENT_PROCESS = 'claude';

/**
 * Closes the Herdr pane the process of a session stopped from the Agents view ran in (ADR 0071). The pane is the one
 * whose foreground holds that very process, found before the stop, among the panes Herdr says run the session; a
 * session also running in another pane, or outside Herdr, never has the wrong pane closed. It is closed only once the
 * process has ended, so Claude Code has saved its session, and only while no other Claude Code has started in it.
 * Anything else leaves the pane open.
 */
export class HerdrPaneCloser {
  readonly #options: Required<HerdrPaneCloserOptions>;
  readonly #closing = new Map<string, Promise<boolean>>();

  constructor(options: HerdrPaneCloserOptions) {
    this.#options = { ...DEFAULTS, ...options };
  }

  /**
   * The pane whose foreground holds the process `pid` of the session `sessionId`, or `null` when no pane Herdr says
   * runs the session holds it, or Herdr can't say.
   */
  async paneOf(sessionId: string, pid: number): Promise<string | null> {
    try {
      const agents = await this.#options.herdr.list({ timeoutMs: this.#options.listTimeoutMs });
      for (const agent of agents.filter((candidate) => candidate.sessionId === sessionId)) {
        const processes = await this.#options.herdr.foregroundProcesses(agent.paneId);
        if (processes?.some((process) => process.pid === pid) === true) return agent.paneId;
      }
      return null;
    } catch {
      return null;
    }
  }

  /**
   * Closes the pane `paneId` once the process `pid` has ended, unless another Claude Code runs in it by then. A
   * second call for a pane already being closed waits on the first. Resolves whether the pane is closed, or already
   * gone; never rejects.
   */
  closeOnceEnded({ paneId, pid }: { paneId: string; pid: number }): Promise<boolean> {
    const pending = this.#closing.get(paneId);
    if (pending !== undefined) return pending;
    const closing = this.#close(paneId, pid).finally(() => this.#closing.delete(paneId));
    this.#closing.set(paneId, closing);
    return closing;
  }

  async #close(paneId: string, pid: number): Promise<boolean> {
    try {
      if (!(await this.#hasEnded(pid))) return false;
      const processes = await this.#options.herdr.foregroundProcesses(paneId);
      if (processes === null) return true;
      const isAgentAgain = processes.some((process) => process.pid !== pid && process.name === AGENT_PROCESS);
      if (isAgentAgain) return false;
      await this.#options.herdr.closePane(paneId);
      return true;
    } catch (error) {
      if (error instanceof HerdrCommandError && error.code?.endsWith('_not_found') === true) return true;
      console.error('mboard could not close the agent’s Herdr pane:', error instanceof Error ? error.message : error);
      return false;
    }
  }

  async #hasEnded(pid: number): Promise<boolean> {
    const { exists, exitWaitMs, exitStepMs } = this.#options;
    const deadline = Date.now() + exitWaitMs;
    while (exists(pid)) {
      if (Date.now() >= deadline) return false;
      await new Promise((resolve) => setTimeout(resolve, exitStepMs));
    }
    return true;
  }
}
