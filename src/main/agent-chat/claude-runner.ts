import { execFile } from 'node:child_process';
import { realpath } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { locateCommand } from '../platform/locate-command';
import type { RunClaude } from './agent-orchestrator';

/** How long one Claude Code call may take before it is stopped, in milliseconds. */
const CLAUDE_TIMEOUT_MS = 120_000;
const MAX_OUTPUT_BYTES = 4 * 1024 * 1024;

/** What the person is told when Claude Code can't be run. */
export const ClaudeRunnerMessage = {
  notFound: "mboard couldn't find Claude Code (the claude command). Install it, or check your shell's PATH.",
  timedOut: 'Claude took too long to answer. Try again.',
  failed: 'Claude Code stopped with an error. Try again.',
  failedWith: (reason: string) => `Claude Code stopped: ${reason}. If it doesn't know an option, update Claude Code.`,
} as const;

/** How long after not finding `claude` mboard looks for it again, in milliseconds. */
const LOCATE_RETRY_MS = 60_000;

/**
 * The environment Claude Code runs in: mboard's own, under `CLAUDE_CONFIG_DIR` when a config folder is named and
 * without it when none is, so one set where mboard was launched can't choose the account, and with the folders of
 * `claude` and of the file it links to first on `PATH`, so an npm-installed `claude` finds its `node` when mboard was
 * opened from the Dock.
 */
export async function claudeEnvironment(
  bin: string,
  configDir: string | null,
  base: NodeJS.ProcessEnv = process.env,
): Promise<NodeJS.ProcessEnv> {
  const real = await realpath(bin).catch(() => bin);
  const folders = [...new Set([path.dirname(bin), path.dirname(real)])];
  const env: NodeJS.ProcessEnv = { ...base, PATH: [...folders, base['PATH'] ?? ''].filter(Boolean).join(':') };
  if (configDir === null) delete env['CLAUDE_CONFIG_DIR'];
  else env['CLAUDE_CONFIG_DIR'] = configDir;
  return env;
}

/** The first line Claude Code wrote to its error output, cut to fit a message, or `null` when it wrote none. */
function firstLineOf(stderr: string): string | null {
  const line = stderr
    .split('\n')
    .map((text) => text.trim())
    .find((text) => text !== '');
  return line === undefined ? null : line.slice(0, 200);
}

/**
 * Runs the person's `claude` command, found as a terminal would find it, in the system's temporary folder so no
 * project's instructions or settings are read, with its input closed, in `claudeEnvironment`, and stops it after two
 * minutes. Output that is JSON is Claude Code's answer, even when it exits with an error; otherwise the first line it
 * wrote to its error output says what went wrong. A `claude` not found is looked for again after a minute.
 */
export function createClaudeRunner({ home, shell }: { home: string; shell: string }): RunClaude {
  let found: Promise<string> | null = null;
  let missedAt = Number.NEGATIVE_INFINITY;
  return async (args, configDir) => {
    if (found === null && performance.now() - missedAt < LOCATE_RETRY_MS) throw new Error(ClaudeRunnerMessage.notFound);
    found ??= locateCommand({ name: 'claude', home, shell }).catch((error: unknown) => {
      found = null;
      missedAt = performance.now();
      throw error;
    });
    let bin: string;
    try {
      bin = await found;
    } catch {
      throw new Error(ClaudeRunnerMessage.notFound);
    }
    const env = await claudeEnvironment(bin, configDir);
    return new Promise<string>((resolve, reject) => {
      const child = execFile(
        bin,
        [...args],
        { cwd: os.tmpdir(), env, timeout: CLAUDE_TIMEOUT_MS, maxBuffer: MAX_OUTPUT_BYTES },
        (error, stdout, stderr) => {
          if (error === null) {
            resolve(stdout);
            return;
          }
          const failure = error as NodeJS.ErrnoException & { killed?: boolean; signal?: string | null };
          const exited = typeof failure.code === 'number';
          if (exited && stdout.trim().startsWith('{')) {
            resolve(stdout);
            return;
          }
          console.error(`mboard: claude stopped (${String(failure.code ?? failure.signal ?? 'unknown')})`);
          if (failure.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') {
            reject(new Error(ClaudeRunnerMessage.failed));
          } else if (failure.killed === true) {
            reject(new Error(ClaudeRunnerMessage.timedOut));
          } else {
            const reason = firstLineOf(stderr);
            reject(new Error(reason === null ? ClaudeRunnerMessage.failed : ClaudeRunnerMessage.failedWith(reason)));
          }
        },
      );
      child.stdin?.end();
    });
  };
}
