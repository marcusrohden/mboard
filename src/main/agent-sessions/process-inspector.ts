import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { compareStartTimes } from '../../domain';

const execFileAsync = promisify(execFile);
const PS = '/bin/ps';
const PS_TIMEOUT_MS = 2000;

/** What main asks the system about a process. */
export interface ProcessInspector {
  /** Whether a process with this pid exists, including one mboard may not signal. */
  exists(pid: number): boolean;
  /** The process's start time as `ps -o lstart` prints it in UTC, or `null` when it can't be read. */
  startTimeUtc(pid: number): Promise<string | null>;
}

/** Asks `/bin/ps` and `kill(pid, 0)`, which never affects the process. */
export const systemProcessInspector: ProcessInspector = {
  exists(pid) {
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === 'EPERM';
    }
  },
  async startTimeUtc(pid) {
    const output = await readPs(['-o', 'lstart=', '-p', String(pid)]);
    return output === null || output === '' ? null : output;
  },
};

/** The process's arguments as `ps` prints them, whole, or `null` when they can't be read. */
export async function commandLineOf(pid: number): Promise<string | null> {
  const output = await readPs(['-ww', '-o', 'args=', '-p', String(pid)]);
  return output === null || output === '' ? null : output;
}

async function readPs(args: readonly string[]): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync(PS, [...args], {
      timeout: PS_TIMEOUT_MS,
      env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' },
    });
    return stdout.trim();
  } catch {
    return null;
  }
}

/**
 * Answers "is the process that wrote this session record still running?" for display.
 *
 * A pid alone isn't enough: after a crash the record lingers and macOS can give the pid to another program. So the
 * first time a pid is seen, its start time is compared with the one Claude recorded, and the answer is kept until the
 * pid goes away, so a pid macOS later gives to another program is compared afresh. An answer `ps` couldn't give is
 * never kept. This check leans towards "alive" when it can't tell; stopping a session checks again, strictly.
 */
export class SessionLiveness {
  readonly #inspector: ProcessInspector;
  readonly #verdicts = new Map<string, boolean>();

  constructor(inspector: ProcessInspector) {
    this.#inspector = inspector;
  }

  async isAlive(pid: number, procStart: string | null): Promise<boolean> {
    const key = `${pid}|${procStart}`;
    if (!this.#inspector.exists(pid)) {
      this.#verdicts.delete(key);
      return false;
    }
    if (procStart === null) return true;
    const kept = this.#verdicts.get(key);
    if (kept !== undefined) return kept;
    const actual = await this.#inspector.startTimeUtc(pid);
    const verdict = actual === null ? null : compareStartTimes(actual, procStart);
    if (verdict === null) return true;
    this.#verdicts.set(key, verdict);
    return verdict;
  }

  /** Forgets the answers for records that are gone, so memory stays flat. */
  retainOnly(present: Iterable<{ pid: number; procStart: string | null }>): void {
    const keep = new Set([...present].map(({ pid, procStart }) => `${pid}|${procStart}`));
    for (const key of this.#verdicts.keys()) if (!keep.has(key)) this.#verdicts.delete(key);
  }
}
