import { execFile } from 'node:child_process';
import { access, constants } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const HERDR_TIMEOUT_MS = 5000;
const SHELL_LOOKUP_TIMEOUT_MS = 5000;
const LOCATE_RETRY_MS = 60_000;

/** The code a `HerdrCommandError` has when Herdr didn't answer in time: the command may still have run. */
export const HERDR_TIMED_OUT = 'timed_out';

/**
 * Runs one Herdr CLI command and resolves with its JSON reply, its text when it isn't JSON (as `agent read`
 * prints), or `null` when it printed nothing. `timeoutMs` gives a command that waits, such as `agent start`, longer
 * than the usual few seconds.
 */
export type RunHerdr = (args: readonly string[], options?: { timeoutMs?: number }) => Promise<unknown>;

/** Herdr refused a command, with the code it gave, such as `agent_blocked` or `agent_not_found`. */
export class HerdrCommandError extends Error {
  readonly code: string | null;

  constructor(code: string | null) {
    super("Herdr didn't do what mboard asked. Check that Herdr is running.");
    this.name = 'HerdrCommandError';
    this.code = code;
  }
}

function parseReply(stdout: string): unknown {
  if (stdout.trim() === '') return null;
  try {
    return JSON.parse(stdout) as unknown;
  } catch {
    return stdout;
  }
}

/** The code in Herdr's JSON error on stderr, such as `agent_blocked`, or `null`. */
function errorCodeOf(stderr: unknown): string | null {
  if (typeof stderr !== 'string') return null;
  try {
    const code = (JSON.parse(stderr) as { error?: { code?: unknown } }).error?.code;
    return typeof code === 'string' ? code : null;
  } catch {
    return null;
  }
}

/** Herdr isn't installed, or mboard couldn't find it. */
export class HerdrNotFoundError extends Error {
  constructor() {
    super("mboard couldn't find Herdr. Install it, or check that `herdr` runs in your terminal.");
    this.name = 'HerdrNotFoundError';
  }
}

interface HerdrRunnerOptions {
  override: string | undefined;
  home: string;
  shell: string;
  /** A clock that always runs, in milliseconds, for waiting before looking for Herdr again. */
  elapsed?: () => number;
  /** How long a command may take, in milliseconds. */
  timeoutMs?: number;
}

/** What a failed command says about itself, without its arguments or output, which can hold a message. */
function failureOf(error: unknown, code: string | null): string {
  const { code: exit, signal } = error as { code?: unknown; signal?: unknown };
  const parts = [`code ${code ?? 'none'}`];
  if (typeof exit === 'number' || typeof exit === 'string') parts.push(`exit ${exit}`);
  if (typeof signal === 'string') parts.push(`signal ${signal}`);
  return parts.join(', ');
}

/**
 * Drives the Herdr CLI with an argument array and no shell. An app opened from Finder doesn't get the PATH the
 * person's shell builds (ADR 0011), so the `herdr` command is found once, then kept: `override` when set, else the
 * usual install folders, else `command -v herdr` in the person's interactive login shell. When it can't be found,
 * mboard waits a minute before looking again, so a poll doesn't start a login shell every second. A failure is
 * logged by command name, Herdr's error code, exit status and signal only: never the arguments or the output.
 */
export function createHerdrRunner(options: HerdrRunnerOptions): RunHerdr {
  const elapsed = options.elapsed ?? (() => performance.now());
  let found: Promise<string> | null = null;
  let retryAt = 0;
  const locate = (): Promise<string> => {
    if (found === null && elapsed() < retryAt) return Promise.reject(new HerdrNotFoundError());
    found ??= locateHerdr(options).catch((error: unknown) => {
      found = null;
      retryAt = elapsed() + LOCATE_RETRY_MS;
      throw error;
    });
    return found;
  };
  return async (args, command) => {
    const bin = await locate();
    try {
      const timeout = command?.timeoutMs ?? options.timeoutMs ?? HERDR_TIMEOUT_MS;
      const { stdout } = await execFileAsync(bin, [...args], { timeout });
      return parseReply(stdout);
    } catch (error) {
      const failure = error as { stderr?: unknown; killed?: unknown; code?: unknown };
      if (failure.code === 'ENOENT') found = null;
      const code = failure.killed === true ? HERDR_TIMED_OUT : errorCodeOf(failure.stderr);
      console.error(`mboard: herdr ${args[0] ?? ''} ${args[1] ?? ''} failed (${failureOf(error, code)})`);
      throw new HerdrCommandError(code);
    }
  };
}

async function locateHerdr({
  override,
  home,
  shell,
}: {
  override: string | undefined;
  home: string;
  shell: string;
}): Promise<string> {
  if (override !== undefined) return override;
  const usual = [path.join(home, '.local', 'bin', 'herdr'), '/opt/homebrew/bin/herdr', '/usr/local/bin/herdr'];
  for (const candidate of usual) if (await isExecutable(candidate)) return candidate;

  try {
    const stdout = await runLookupShell(shell);
    const line = stdout
      .split('\n')
      .map((text) => text.trim())
      .findLast((text) => path.isAbsolute(text));
    if (line !== undefined && (await isExecutable(line))) return line;
  } catch {
    throw new HerdrNotFoundError();
  }
  throw new HerdrNotFoundError();
}

/**
 * Runs `command -v herdr` in the person's interactive login shell. Its input is closed, so a profile that asks
 * something gets end of input instead of waiting, and a shell that still hangs is killed with SIGKILL, which an
 * interactive shell can't ignore as it does SIGTERM.
 */
function runLookupShell(shell: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      shell,
      ['-ilc', 'command -v herdr'],
      { timeout: SHELL_LOOKUP_TIMEOUT_MS, killSignal: 'SIGKILL' },
      (error, stdout) => (error === null ? resolve(stdout) : reject(error)),
    );
    child.stdin?.end();
  });
}

async function isExecutable(file: string): Promise<boolean> {
  try {
    await access(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}
