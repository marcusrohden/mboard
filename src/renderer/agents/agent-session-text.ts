import type { AgentSession, AgentSessionOpened, AgentSessionState, SubagentState } from '../../shared/contract';

export const SESSION_STATE_LABELS: Readonly<Record<AgentSessionState, string>> = {
  working: 'Working',
  idle: 'Idle',
  ended: 'Ended',
};

export const SUBAGENT_STATE_LABELS: Readonly<Record<SubagentState, string>> = {
  running: 'Running',
  stalled: 'Quiet 10m+',
  stopped: 'Stopped',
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

export const OPENED_MESSAGES: Readonly<Record<AgentSessionOpened, string>> = {
  openedInClaude: 'Opened in the Claude app.',
  focusedInHerdr: 'Brought forward in Herdr.',
  resumedInHerdr: 'Resumed in a new Herdr tab.',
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

/** A session's name, or the start of its id when it has none. */
export function sessionName(session: Pick<AgentSession, 'record'>): string {
  return session.record.name ?? session.record.sessionId.slice(0, 8);
}

/** What opening a session does, as a button's title, or `null` when it can't be opened from the Agents view. */
export function openDescription(session: Pick<AgentSession, 'record' | 'state'>): string | null {
  const { entrypoint, hostSessionId } = session.record;
  if (entrypoint === 'claude-desktop') return hostSessionId === null ? null : 'Open in the Claude app';
  if (entrypoint === 'cli') return session.state === 'ended' ? 'Resume in a new Herdr tab' : 'Bring forward in Herdr';
  return null;
}
