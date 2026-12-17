import { herdrAgentForSession, type HerdrAgentStatus } from '../../domain';

/** The few Herdr commands closing an agent's pane needs. */
export interface HerdrPanes {
  list(options?: {
    timeoutMs?: number;
  }): Promise<{ paneId: string; sessionId: string | null; status: HerdrAgentStatus }[]>;
  get(paneId: string): Promise<{ sessionId: string | null } | null>;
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

/**
 * Closes the Herdr pane an agent session ran in once the session is stopped from the Agents view (ADR 0071). The pane
 * is found before the stop, while Herdr still names the session in it, and closed only once the session's process has
 * ended, so Claude Code has saved its session, and only while the pane runs no other session, so a pane someone
 * reused is left alone. A session Herdr doesn't run, or a process that hasn't ended in time, leaves everything open.
 */
export class HerdrPaneCloser {
  readonly #options: Required<HerdrPaneCloserOptions>;

  constructor(options: HerdrPaneCloserOptions) {
    this.#options = { ...DEFAULTS, ...options };
  }

  /** The pane Herdr runs the session `sessionId` in, or `null` when it runs it in none or can't say. */
  async paneOf(sessionId: string): Promise<string | null> {
    try {
      const agents = await this.#options.herdr.list({ timeoutMs: this.#options.listTimeoutMs });
      return herdrAgentForSession(agents, sessionId)?.paneId ?? null;
    } catch {
      return null;
    }
  }

  /**
   * Closes the pane `paneId` once the process `pid` of the session `sessionId` has ended, unless the pane runs
   * another session by then. Resolves whether it closed the pane; never rejects.
   */
  async closeOnceEnded({
    paneId,
    sessionId,
    pid,
  }: {
    paneId: string;
    sessionId: string;
    pid: number;
  }): Promise<boolean> {
    if (!(await this.#hasEnded(pid))) return false;
    try {
      const agent = await this.#options.herdr.get(paneId);
      const isReused = agent !== null && agent.sessionId !== null && agent.sessionId !== sessionId;
      if (isReused) return false;
      await this.#options.herdr.closePane(paneId);
      return true;
    } catch (error) {
      console.error('mboard could not close the agent’s Herdr pane:', error instanceof Error ? error.message : error);
      return false;
    }
  }

  async #hasEnded(pid: number): Promise<boolean> {
    const { exists, exitWaitMs, exitStepMs } = this.#options;
    for (let waited = 0; waited <= exitWaitMs; waited += exitStepMs) {
      if (!exists(pid)) return true;
      await new Promise((resolve) => setTimeout(resolve, exitStepMs));
    }
    return !exists(pid);
  }
}
