import { isAwaitingBackground } from '../../domain';
import type { AgentSession, SubagentState } from '../../shared/contract';

export const SUBAGENT_STATE_LABELS: Readonly<Record<SubagentState, string>> = {
  running: 'Running',
  quiet: 'Quiet 10m+',
  done: 'Done',
};

const ENTRYPOINT_LABELS: Readonly<Record<string, string>> = {
  'claude-desktop': 'Claude app',
  cli: 'Terminal',
  'sdk-ts': 'SDK',
  'sdk-py': 'SDK',
  vscode: 'VS Code',
  jetbrains: 'JetBrains',
};

/** Where a session was started, in words, such as `Claude app` or `Terminal`. */
export function entrypointLabel(entrypoint: string | null): string {
  return entrypoint === null ? 'Unknown' : (ENTRYPOINT_LABELS[entrypoint] ?? entrypoint);
}

/** How long ago `at` was, against the main process's `now`, for example `12s ago`, `5m ago` or `3h ago`. */
export function formatAgo(at: number | null, now: number): string {
  if (at === null) return '';
  const seconds = Math.max(0, Math.round((now - at) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours}h ago` : `${Math.round(hours / 24)}d ago`;
}

/** How long a session has run, for example `up 5m` or `up 2h 10m`. */
export function formatUptime(startedAt: number | null, now: number): string {
  if (startedAt === null) return '';
  const minutes = Math.max(0, Math.floor((now - startedAt) / 60_000));
  return minutes < 60 ? `up ${minutes}m` : `up ${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}

/** A folder with the home folder as `~`, and the Claude app's per-session scratch folders named as such. */
export function shortenPath(folder: string | null): string {
  if (folder === null) return '';
  return folder
    .replace(/^\/Users\/[^/]+/, '~')
    .replace(/^~\/Library\/Application Support\/Claude\/scratch-workspaces\/.*/, 'a Claude app session folder');
}

/** A model name without its `claude-` prefix, such as `opus-5-5`. */
export function shortModel(model: string | null): string | null {
  return model === null ? null : model.replace(/^claude-/, '');
}

/** What a session is called: its label, its project folder's name or the Claude app's chat title. */
export function sessionName(session: Pick<AgentSession, 'label'>): string {
  return session.label;
}

/**
 * What a session left running in the background, such as a server, as the views show it beside its stage, or `null`
 * when it has nothing: an idle session's stage is idle whatever runs for it (ADR 0070).
 */
export function backgroundTasksLabel(
  session: Pick<AgentSession, 'record' | 'state' | 'activity' | 'herdrStatus'>,
): string | null {
  if (!isAwaitingBackground(session)) return null;
  const count = session.activity.backgroundTasks.length;
  return `${count} ${count === 1 ? 'task' : 'tasks'} in background`;
}
