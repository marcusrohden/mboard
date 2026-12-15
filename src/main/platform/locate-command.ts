import { execFile } from 'node:child_process';
import { access, constants } from 'node:fs/promises';
import path from 'node:path';

const SHELL_LOOKUP_TIMEOUT_MS = 5000;

/** Where to look for a command-line tool, which an app opened from the Dock can't find on its own `PATH`. */
export interface CommandLookup {
  /** The command's name, such as `herdr` or `claude`. */
  name: string;
  /** A path set for testing, used as it is. */
  override?: string | undefined;
  home: string;
  /** The person's login shell, asked last. */
  shell: string;
}

/**
 * The absolute path of a command-line tool: `override` when set; else the first of `~/.local/bin`, Homebrew's and
 * `/usr/local/bin` that holds it, executable; else what `command -v` says in the person's interactive login shell, as
 * they would find it in a terminal. Rejects when none has it.
 */
export async function locateCommand({ name, override, home, shell }: CommandLookup): Promise<string> {
  if (override !== undefined) return override;
  const usual = [path.join(home, '.local', 'bin', name), `/opt/homebrew/bin/${name}`, `/usr/local/bin/${name}`];
  for (const candidate of usual) if (await isExecutable(candidate)) return candidate;
  const stdout = await runLookupShell(shell, name);
  const line = stdout
    .split('\n')
    .map((text) => text.trim())
    .findLast((text) => path.isAbsolute(text));
  if (line !== undefined && (await isExecutable(line))) return line;
  throw new Error(`${name} isn't on this Mac's PATH.`);
}

/**
 * Runs `command -v <name>` in the person's interactive login shell. Its input is closed, so a profile that asks
 * something gets end of input instead of waiting, and a shell that still hangs is killed with SIGKILL, which an
 * interactive shell can't ignore as it does SIGTERM.
 */
function runLookupShell(shell: string, name: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      shell,
      ['-ilc', `command -v ${name}`],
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
