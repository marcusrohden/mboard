import { compareStartTimes, type AgentSessionRecord } from '../../domain';
import type { ProcessInspector } from './process-inspector';

/** The signal a stop sends: SIGTERM lets Claude Code save and exit, SIGKILL ends it at once. */
export type StopSignal = 'SIGTERM' | 'SIGKILL';

/** Sends a signal to one process. Throws an error with `code` `ESRCH` or `EPERM` like `process.kill`. */
export type SignalProcess = (pid: number, signal: StopSignal) => void;

export const StopMessage = {
  unverifiable: (pid: number) =>
    `mboard couldn't confirm that process ${pid} is still this session, so it didn't stop it.`,
  notRunning: (pid: number) => `Process ${pid} isn't running any more.`,
  otherProgram: (pid: number) =>
    `Process ${pid} isn't this session any more: macOS gave its number to another program. Nothing was stopped.`,
  notAllowed: (pid: number) => `mboard isn't allowed to stop process ${pid}.`,
};

/**
 * Stops the process behind an agent session, after proving it is still the process that wrote the session's record
 * (ADR 0022).
 *
 * Unlike the liveness check the view uses, this fails closed. The start time is read again, never from a cache,
 * just before the signal, and anything that can't be confirmed is refused: no recorded start time, `ps` saying
 * nothing, or a time that doesn't parse. So a pid macOS has given to another program is never signalled. Only the
 * session's own pid is signalled, never a process group, and never pid 1 or less.
 */
export class AgentSessionStopper {
  readonly #inspector: ProcessInspector;
  readonly #signal: SignalProcess;

  constructor(inspector: ProcessInspector, signal: SignalProcess = (pid, name) => process.kill(pid, name)) {
    this.#inspector = inspector;
    this.#signal = signal;
  }

  /**
   * Sends SIGTERM, or SIGKILL when `force` is set, and resolves with the signal sent.
   *
   * @throws Error with a user-presentable message when the process can't be confirmed, is gone or can't be signalled.
   */
  async stop({ pid, procStart }: Pick<AgentSessionRecord, 'pid' | 'procStart'>, force: boolean): Promise<StopSignal> {
    if (!Number.isInteger(pid) || pid <= 1 || procStart === null) throw new Error(StopMessage.unverifiable(pid));

    const actual = await this.#inspector.startTimeUtc(pid);
    if (actual === null) {
      throw new Error(this.#inspector.exists(pid) ? StopMessage.unverifiable(pid) : StopMessage.notRunning(pid));
    }
    const same = compareStartTimes(actual, procStart);
    if (same === null) throw new Error(StopMessage.unverifiable(pid));
    if (!same) throw new Error(StopMessage.otherProgram(pid));

    const signal: StopSignal = force ? 'SIGKILL' : 'SIGTERM';
    try {
      this.#signal(pid, signal);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === 'ESRCH') throw new Error(StopMessage.notRunning(pid));
      if (code === 'EPERM') throw new Error(StopMessage.notAllowed(pid));
      throw error;
    }
    return signal;
  }
}
