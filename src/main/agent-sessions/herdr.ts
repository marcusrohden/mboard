import { execFile } from 'node:child_process';
import { access, constants } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const HERDR_TIMEOUT_MS = 5000;
const SHELL_LOOKUP_TIMEOUT_MS = 5000;

/** Runs one Herdr CLI command and resolves with its JSON reply, or `null` when it printed nothing. */
export type RunHerdr = (args: readonly string[]) => Promise<unknown>;

/** Herdr isn't installed, or mboard couldn't find it. */
export class HerdrNotFoundError extends Error {
  constructor() {
    super("mboard couldn't find Herdr. Install it, or check that `herdr` runs in your terminal.");
    this.name = 'HerdrNotFoundError';
  }
}

/**
 * Drives the Herdr CLI with an argument array and no shell. An app opened from Finder doesn't get the PATH the
 * person's shell builds (ADR 0011), so the `herdr` command is found once, then kept: `override` when set, else the
 * usual install folders, else `command -v herdr` in the person's interactive login shell.
 */
export function createHerdrRunner(options: { override: string | undefined; home: string; shell: string }): RunHerdr {
  let found: Promise<string> | null = null;
  const locate = (): Promise<string> => {
    found ??= locateHerdr(options).catch((error: unknown) => {
      found = null;
      throw error;
    });
    return found;
  };
  return async (args) => {
    const bin = await locate();
    try {
      const { stdout } = await execFileAsync(bin, [...args], { timeout: HERDR_TIMEOUT_MS });
      return stdout.trim() === '' ? null : (JSON.parse(stdout) as unknown);
    } catch (error) {
      const detail = (error as { stderr?: unknown }).stderr;
      console.error(`mboard: herdr ${args.join(' ')} failed:`, detail ?? error);
      throw new Error("Herdr didn't do what mboard asked. Check that Herdr is running.");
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
