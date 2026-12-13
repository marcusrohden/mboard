/**
 * Agent sessions: the Claude Code sessions running on this Mac, read from the files Claude Code writes in each
 * of its config folders (ADR 0022). These are the pure rules; main reads the files and the processes.
 */

/** Claude's own busy/idle flag when it reports one, folded with the process being alive. */
export type AgentSessionState = 'working' | 'idle' | 'ended';

/** A subagent is running, quiet for a while, stopped with its session, or done. */
export type SubagentState = 'running' | 'quiet' | 'stopped' | 'done';

/** How an agent session was started, as Claude Code records it, such as `cli` or `claude-desktop`. */
export type AgentSessionEntrypoint = string;

/** What the latest entries of a session's (or subagent's) transcript say it is doing. */
export interface AgentSessionActivity {
  /** The latest tool call's name. */
  lastTool: string | null;
  /** A one-line summary of the latest tool call's input. */
  lastToolSummary: string | null;
  /** The latest prompt typed into this thread, without the blocks the harness adds. */
  lastPrompt: string | null;
  /** The model of the latest assistant message. */
  model: string | null;
  /** Epoch milliseconds of the latest prompt or reply. */
  lastEventAt: number | null;
  /** Whether the latest assistant step finished its turn. */
  turnEnded: boolean;
  /** Tool calls seen since mboard started reading the transcript. */
  toolCalls: number;
}

/** One `sessions/<pid>.json` record, as Claude Code wrote it, and whether its process still runs. */
export interface AgentSessionRecord {
  /** The Claude config folder the record is in, such as `~/.claude` or `~/.claude-work`. */
  configDir: string;
  pid: number;
  sessionId: string;
  name: string | null;
  cwd: string | null;
  /** Claude's own `busy` or `idle` flag, or `null` from versions that don't write one. */
  status: string | null;
  entrypoint: AgentSessionEntrypoint | null;
  /** The process's start time as Claude recorded it, in `ps -o lstart` form. */
  procStart: string | null;
  /** Epoch milliseconds. */
  startedAt: number | null;
  /** Epoch milliseconds. */
  statusUpdatedAt: number | null;
  /** The Claude app's id for a session it runs, `local_<uuid>`. */
  hostSessionId: string | null;
  /** Whether the Claude app started this process ahead of time, as a standby. */
  spare: boolean;
  /** Whether the process that wrote the record still runs. */
  alive: boolean;
}

/** A subagent one agent session started, from its `subagents/agent-<id>.meta.json` and transcript. */
export interface Subagent {
  id: string;
  agentType: string | null;
  description: string | null;
  model: string | null;
  background: boolean;
  state: SubagentState;
  /** Epoch milliseconds of the latest write to its transcript. */
  updatedAt: number;
  activity: AgentSessionActivity;
}

/** One agent session as the Agents view shows it. `key` is `<configDir>:<sessionId>`. */
export interface AgentSession {
  key: string;
  record: AgentSessionRecord;
  state: AgentSessionState;
  /** Epoch milliseconds when mboard saw it end, or `null` while it runs. */
  endedAt: number | null;
  activity: AgentSessionActivity;
  subagents: Subagent[];
}

/** Every agent session to show, working first, and the main process's clock as epoch milliseconds. */
export interface AgentSessionsSnapshot {
  sessions: AgentSession[];
  now: number;
}

/** What opening an agent session did. */
export type AgentSessionOpened = 'openedInClaude' | 'focusedInHerdr' | 'resumedInHerdr';

const SUMMARY_MAX_LENGTH = 140;
const UNKNOWN_STATUS_ACTIVE_WINDOW_MS = 30_000;
const START_TIME_TOLERANCE_MS = 1000;
const STATE_ORDER: Readonly<Record<AgentSessionState, number>> = { working: 0, idle: 1, ended: 2 };
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CLAUDE_APP_SESSION_ID = /^local_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Blocks the harness adds to a user turn. Only these named tags are dropped, so pasted text such as
 * `Map<string, number>` stays as typed.
 */
const INJECTED_BLOCK =
  /<(system-reminder|task-notification|command-[a-z]+|local-command-[a-z]+|user-prompt-submit-hook|[a-z]+-event|agent-message|relay|pasted_content)\b[^>]*>[\s\S]*?<\/\1>/g;

/** The fields of a tool call's input that describe it best, most telling first. */
const TOOL_INPUT_SUMMARY_KEYS = [
  'description',
  'file_path',
  'path',
  'pattern',
  'query',
  'url',
  'command',
  'prompt',
  'skill',
  'action',
] as const;

type TranscriptEntry = Readonly<Record<string, unknown>>;

/** The activity of a transcript nothing has been read from yet. */
export function emptyAgentSessionActivity(): AgentSessionActivity {
  return {
    lastTool: null,
    lastToolSummary: null,
    lastPrompt: null,
    model: null,
    lastEventAt: null,
    turnEnded: false,
    toolCalls: 0,
  };
}

/**
 * Folds newly appended transcript entries, oldest first, into the activity read so far. Returns a new activity
 * and never changes its inputs. Entries of other kinds, and anything that isn't an object, are skipped.
 */
export function foldAgentSessionActivity(
  previous: AgentSessionActivity,
  entries: readonly unknown[],
): AgentSessionActivity {
  return entries.reduce<AgentSessionActivity>(
    (activity, entry) => (isRecord(entry) ? applyEntry(activity, entry) : activity),
    previous,
  );
}

function applyEntry(activity: AgentSessionActivity, entry: TranscriptEntry): AgentSessionActivity {
  if (entry['type'] === 'assistant') return applyAssistant(activity, entry);
  if (entry['type'] === 'user') return applyUser(activity, entry);
  if (entry['type'] === 'last-prompt' && typeof entry['lastPrompt'] === 'string') {
    return { ...activity, lastPrompt: cleanPrompt(entry['lastPrompt']) ?? activity.lastPrompt };
  }
  return activity;
}

function applyAssistant(activity: AgentSessionActivity, entry: TranscriptEntry): AgentSessionActivity {
  const message = recordAt(entry, 'message');
  const toolUses = contentBlocks(message).filter((block) => block['type'] === 'tool_use');
  const lastToolUse = toolUses.at(-1);
  return {
    ...activity,
    model: stringAt(message, 'model') ?? activity.model,
    lastEventAt: timestampOf(entry) ?? activity.lastEventAt,
    lastTool: (lastToolUse && stringAt(lastToolUse, 'name')) ?? activity.lastTool,
    lastToolSummary: lastToolUse ? summariseToolInput(lastToolUse['input']) : activity.lastToolSummary,
    toolCalls: activity.toolCalls + toolUses.length,
    turnEnded: message?.['stop_reason'] === 'end_turn',
  };
}

function applyUser(activity: AgentSessionActivity, entry: TranscriptEntry): AgentSessionActivity {
  const prompt = typedPrompt(entry);
  return {
    ...activity,
    lastEventAt: timestampOf(entry) ?? activity.lastEventAt,
    lastPrompt: prompt ?? activity.lastPrompt,
    turnEnded: prompt === null ? entry['toolEndsTurn'] === true || activity.turnEnded : false,
  };
}

/** The most telling field of a tool call's input, on one line, or `null` when it has none. */
export function summariseToolInput(input: unknown): string | null {
  if (!isRecord(input)) return null;
  const key = TOOL_INPUT_SUMMARY_KEYS.find((candidate) => typeof input[candidate] === 'string');
  return key === undefined ? null : truncate(input[key] as string);
}

function typedPrompt(entry: TranscriptEntry): string | null {
  if (entry['isMeta'] === true) return null;
  const content = recordAt(entry, 'message')?.['content'];
  if (typeof content === 'string') return cleanPrompt(content);
  if (!Array.isArray(content)) return null;
  const blocks = content.filter(isRecord);
  if (blocks.some((block) => block['type'] === 'tool_result')) return null;
  const text = blocks
    .filter((block) => block['type'] === 'text' && typeof block['text'] === 'string')
    .map((block) => block['text'] as string)
    .join('\n');
  return text === '' ? null : cleanPrompt(text);
}

function cleanPrompt(text: string): string | null {
  const withoutInjected = text.replace(INJECTED_BLOCK, '').trim();
  return withoutInjected === '' ? null : truncate(withoutInjected);
}

function truncate(text: string): string {
  const singleLine = text.replace(/\s+/g, ' ').trim();
  return singleLine.length > SUMMARY_MAX_LENGTH ? `${singleLine.slice(0, SUMMARY_MAX_LENGTH - 1)}…` : singleLine;
}

function contentBlocks(message: TranscriptEntry | null): TranscriptEntry[] {
  const content = message?.['content'];
  return Array.isArray(content) ? content.filter(isRecord) : [];
}

function timestampOf(entry: TranscriptEntry): number | null {
  const parsed = typeof entry['timestamp'] === 'string' ? Date.parse(entry['timestamp']) : Number.NaN;
  return Number.isNaN(parsed) ? null : parsed;
}

function recordAt(value: TranscriptEntry, key: string): TranscriptEntry | null {
  const field = value[key];
  return isRecord(field) ? field : null;
}

function stringAt(value: TranscriptEntry | null, key: string): string | null {
  const field = value?.[key];
  return typeof field === 'string' ? field : null;
}

function isRecord(value: unknown): value is TranscriptEntry {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * A session's state: ended once its process is gone, else Claude's own busy or idle flag. For versions that
 * don't write one, working means a prompt or reply in the last 30 seconds whose turn hasn't ended.
 */
export function agentSessionState(
  record: Pick<AgentSessionRecord, 'alive' | 'status'>,
  activity: Pick<AgentSessionActivity, 'lastEventAt' | 'turnEnded'>,
  now: number,
): AgentSessionState {
  if (!record.alive) return 'ended';
  if (record.status === 'busy') return 'working';
  if (record.status === 'idle') return 'idle';
  const recentlyActive = activity.lastEventAt !== null && now - activity.lastEventAt < UNKNOWN_STATUS_ACTIVE_WINDOW_MS;
  return recentlyActive && !activity.turnEnded ? 'working' : 'idle';
}

/** A subagent's state: done once it says so, stopped when its session ended, quiet after `staleMs` without writes. */
export function subagentState(input: {
  finished: boolean;
  parentAlive: boolean;
  idleMs: number;
  staleMs: number;
}): SubagentState {
  if (input.finished) return 'done';
  if (!input.parentAlive) return 'stopped';
  if (input.idleMs > input.staleMs) return 'quiet';
  return 'running';
}

/**
 * Whether a session is the Claude app's standby process that nobody has used: a spare is started ahead of time,
 * attached to an existing session, so a chat opens at once. It counts as used once it is busy, or once a prompt
 * or reply is logged after it started.
 */
export function isUnusedSpare({ record, activity }: Pick<AgentSession, 'record' | 'activity'>): boolean {
  if (!record.spare || record.status === 'busy') return false;
  const usedSinceStart =
    activity.lastEventAt !== null && record.startedAt !== null && activity.lastEventAt >= record.startedAt;
  return !usedSinceStart;
}

/**
 * Keeps one record per session when several pids registered the same session: one that crashed and was resumed,
 * or one the Claude app attached a spare to. A live record wins, then a real process over a spare, then the most
 * recently started.
 */
export function oneRecordPerSession(records: readonly AgentSessionRecord[]): AgentSessionRecord[] {
  const best = new Map<string, AgentSessionRecord>();
  for (const record of records) {
    const key = agentSessionKey(record);
    const current = best.get(key);
    if (current === undefined || ranksHigher(record, current)) best.set(key, record);
  }
  return [...best.values()];
}

function ranksHigher(candidate: AgentSessionRecord, current: AgentSessionRecord): boolean {
  if (candidate.alive !== current.alive) return candidate.alive;
  if (candidate.spare !== current.spare) return !candidate.spare;
  return (candidate.startedAt ?? 0) > (current.startedAt ?? 0);
}

/** The key that identifies a session across polls: its config folder and session id. */
export function agentSessionKey(record: Pick<AgentSessionRecord, 'configDir' | 'sessionId'>): string {
  return `${record.configDir}:${record.sessionId}`;
}

/**
 * Working sessions first, then idle, then ended, each newest first by when it started. The order within a state
 * doesn't follow activity, so cards don't swap places under the pointer with every tool call.
 */
export function compareAgentSessions(a: AgentSession, b: AgentSession): number {
  const byState = STATE_ORDER[a.state] - STATE_ORDER[b.state];
  if (byState !== 0) return byState;
  const byStart = (b.record.startedAt ?? 0) - (a.record.startedAt ?? 0);
  return byStart !== 0 ? byStart : a.key.localeCompare(b.key);
}

/**
 * Whether two start times name the same second: `actualUtc` as `ps -o lstart` prints it with `TZ=UTC`, and
 * `recorded` as Claude wrote it, read either as UTC or as local time. `null` when either can't be read, so a
 * caller that must fail closed can tell "different" from "unknown".
 */
export function compareStartTimes(actualUtc: string, recorded: string): boolean | null {
  const actual = Date.parse(`${normaliseWhitespace(actualUtc)} UTC`);
  const recordedText = normaliseWhitespace(recorded);
  const candidates = [Date.parse(`${recordedText} UTC`), Date.parse(recordedText)].filter(Number.isFinite);
  if (!Number.isFinite(actual) || candidates.length === 0) return null;
  return candidates.some((candidate) => Math.abs(candidate - actual) < START_TIME_TOLERANCE_MS);
}

function normaliseWhitespace(text: string): string {
  return text.trim().replace(/\s+/g, ' ');
}

/** The folder name Claude Code gives a project under `projects/`: its path with every non-alphanumeric as `-`. */
export function claudeProjectSlug(cwd: string): string {
  return cwd.replace(/[^a-zA-Z0-9]/g, '-');
}

/** Whether a session id is a UUID, the only form mboard passes to a shell. */
export function isAgentSessionId(value: string): boolean {
  return SESSION_ID.test(value);
}

/** The link that opens a session in the Claude app, or `null` when its id isn't one the app gave it. */
export function claudeAppSessionLink(hostSessionId: string | null): string | null {
  return hostSessionId !== null && CLAUDE_APP_SESSION_ID.test(hostSessionId)
    ? `claude://claude.ai/epitaxy/${hostSessionId}`
    : null;
}
