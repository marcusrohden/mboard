import { execFile } from 'node:child_process';
import os from 'node:os';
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
} as const;

/**
 * Runs the person's `claude` command, found as a terminal would find it, in the system's temporary folder so no
 * project's instructions or settings are read, with its input closed, under `CLAUDE_CONFIG_DIR` when a config folder
 * is named, and stops it after two minutes.
 */
export function createClaudeRunner({ home, shell }: { home: string; shell: string }): RunClaude {
  let found: Promise<string> | null = null;
  return async (args, configDir) => {
    found ??= locateCommand({ name: 'claude', home, shell }).catch((error: unknown) => {
      found = null;
      throw error;
    });
    let bin: string;
    try {
      bin = await found;
    } catch {
      throw new Error(ClaudeRunnerMessage.notFound);
    }
    const env = configDir === null ? { ...process.env } : { ...process.env, CLAUDE_CONFIG_DIR: configDir };
    return new Promise<string>((resolve, reject) => {
      const child = execFile(
        bin,
        [...args],
        { cwd: os.tmpdir(), env, timeout: CLAUDE_TIMEOUT_MS, maxBuffer: MAX_OUTPUT_BYTES },
        (error, stdout) => {
          if (error === null || stdout.trim().startsWith('{')) {
            resolve(stdout);
            return;
          }
          console.error('mboard: claude failed:', error.message);
          reject(new Error(error.killed === true ? ClaudeRunnerMessage.timedOut : ClaudeRunnerMessage.failed));
        },
      );
      child.stdin?.end();
    });
  };
}
