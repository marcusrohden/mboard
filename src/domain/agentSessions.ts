/**
 * Agent sessions: the Claude Code sessions running on this Mac, read from the files Claude Code writes in each
 * of its config folders (ADR 0022). These are the pure rules; main reads the files and the processes.
 */

import type { HerdrAgentStatus } from './agentChat';
import {
  MAX_BACKGROUND_TASKS,
  backgroundTaskStartedBy,
  idsFinishedBy,
  idsStoppedBy,
  withoutTasks,
  type BackgroundTask,
} from './agentBackground';
import type { DockerContainer } from './dockerContainers';

/** Claude's own busy/idle flag when it reports one. Only sessions whose process still runs are shown. */
export type AgentSessionState = 'working' | 'idle';

/** A subagent is running, quiet for a while, or done. */
export type SubagentState = 'running' | 'quiet' | 'done';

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
  /**
   * What Claude last said to the person since their latest prompt, on one line: the question it asked, or else the
   * last line of its latest text. `null` until it says something after the prompt, and again once its question is
   * answered.
   */
  latestReplyLine: string | null;
  /** The model of the latest assistant message. */
  model: string | null;
  /** Epoch milliseconds of the latest prompt or reply. */
  lastEventAt: number | null;
  /** Whether the latest assistant step finished its turn. */
  turnEnded: boolean;
  /** Whether the thread's latest entry from the person's side is Claude Code's note that the person interrupted it. */
  interrupted: boolean;
  /** The id of the question the session asked the person and is still waiting on, or `null` when none is open. */
  openQuestionId: string | null;
  /** Tool calls seen since mboard started reading the transcript. */
  toolCalls: number;
  /** Tokens in the context window at the latest reply: its input, cache writes and cache reads together. */
  contextTokens: number | null;
  /** Work started in the background that hasn't reported back, oldest first. */
  backgroundTasks: BackgroundTask[];
  /**
   * The folder Claude works in, as the latest entry of the main thread that names one records it. It moves with every
   * change of folder, unlike the session record's, which stays where the session started.
   */
  cwd: string | null;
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
  /** What the views call it: its project folder's name, or the Claude app's chat title (`labelAgentSessions`). */
  label: string;
  record: AgentSessionRecord;
  /**
   * The project Claude works in now: the root of the repository holding the folder it last worked in, when that is
   * where the session started or inside it (`nextProjectFolder`). `null` until there is one.
   */
  projectFolder: string | null;
  /**
   * The start of the system prompt mboard gave the session when it started it (ADR 0057), on one line, or `null` for
   * one started without.
   */
  systemPromptHint: string | null;
  state: AgentSessionState;
  /**
   * What Herdr says the session's agent is doing, for a session Herdr runs, or `null` for one it doesn't or when it
   * isn't answering. Where it is known it decides the session's state and stage, as Herdr's own sidebar shows them
   * (ADR 0070).
   */
  herdrStatus: HerdrAgentStatus | null;
  activity: AgentSessionActivity;
  subagents: Subagent[];
}

/** Every agent session to show, working first, and the main process's clock as epoch milliseconds. */
export interface AgentSessionsSnapshot {
  sessions: AgentSession[];
  /** The Docker containers running on this Mac, for the agents city's pool (ADR 0030). */
  containers: DockerContainer[];
  now: number;
}

const SUMMARY_MAX_LENGTH = 140;
const SYNTHETIC_MODEL = '<synthetic>';
const UNKNOWN_STATUS_ACTIVE_WINDOW_MS = 30_000;
const START_TIME_TOLERANCE_MS = 1000;
const STATE_ORDER: Readonly<Record<AgentSessionState, number>> = { working: 0, idle: 1 };

/**
 * Blocks the harness adds to a user turn. Only these named tags are dropped, so pasted text such as
 * `Map<string, number>` stays as typed.
 */
const INJECTED_BLOCK =
  /<(system-reminder|task-notification|command-[a-z]+|local-command-[a-z]+|user-prompt-submit-hook|[a-z]+-event|agent-message|relay)\b[^>]*>[\s\S]*?<\/\1>/g;

/**
 * Text the person pasted, which Claude Code wraps in a tag. Herdr types every message it sends as a paste. Both
 * tags may carry the paste's id, the closing one as well as the opening one.
 */
const PASTED_BLOCK = /<pasted_content\b[^>]*>[\s\S]*?<\/pasted_content\b[^>]*>/g;
const PASTED_PARTS = /<pasted_content\b[^>]*>([\s\S]*?)<\/pasted_content\b[^>]*>/;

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

/** The tool Claude Code asks the person a question with. */
const QUESTION_TOOL = 'AskUserQuestion';

/** The activity of a transcript nothing has been read from yet. */
export function emptyAgentSessionActivity(): AgentSessionActivity {
  return {
    lastTool: null,
    lastToolSummary: null,
    lastPrompt: null,
    latestReplyLine: null,
    model: null,
    lastEventAt: null,
    turnEnded: false,
    interrupted: false,
    openQuestionId: null,
    toolCalls: 0,
    contextTokens: null,
    backgroundTasks: [],
    cwd: null,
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
  const applied = applyEntryOfKind(activity, entry);
  const cwd = workingFolderIn(entry);
  return cwd === null || cwd === applied.cwd ? applied : { ...applied, cwd };
}

/** The absolute folder an entry says Claude worked in, or `null` when it names none. */
function workingFolderIn(entry: TranscriptEntry): string | null {
  if (entry['isSidechain'] === true) return null;
  const cwd = stringAt(entry, 'cwd');
  return cwd !== null && cwd.startsWith('/') ? cwd : null;
}

function applyEntryOfKind(activity: AgentSessionActivity, entry: TranscriptEntry): AgentSessionActivity {
  if (entry['type'] === 'assistant') return applyAssistant(activity, entry);
  if (entry['type'] === 'user') return finishBackgroundTasks(applyUser(activity, entry), entry);
  if (entry['type'] === 'queue-operation') return finishBackgroundTasks(activity, entry);
  if (entry['type'] === 'system' && entry['subtype'] === 'compact_boundary')
    return { ...activity, contextTokens: null };
  if (entry['type'] === 'last-prompt' && typeof entry['lastPrompt'] === 'string') {
    return { ...activity, lastPrompt: cleanPrompt(entry['lastPrompt']) ?? activity.lastPrompt };
  }
  return activity;
}

function applyAssistant(activity: AgentSessionActivity, entry: TranscriptEntry): AgentSessionActivity {
  const message = recordAt(entry, 'message');
  const toolUses = contentBlocks(message).filter((block) => block['type'] === 'tool_use');
  const lastToolUse = toolUses.at(-1);
  const model = stringAt(message, 'model');
  const isSynthetic = model === SYNTHETIC_MODEL || entry['isApiErrorMessage'] === true;
  const stopped = idsStoppedBy(toolUses);
  const turnEnded = message?.['stop_reason'] === 'end_turn';
  return {
    ...activity,
    contextTokens: isSynthetic
      ? activity.contextTokens
      : (contextTokensOf(recordAt(message ?? {}, 'usage')) ?? activity.contextTokens),
    backgroundTasks: withoutTasks(activity.backgroundTasks, stopped),
    model: isSynthetic ? activity.model : (model ?? activity.model),
    lastEventAt: timestampOf(entry) ?? activity.lastEventAt,
    lastTool: (lastToolUse && stringAt(lastToolUse, 'name')) ?? activity.lastTool,
    lastToolSummary: lastToolUse ? summariseToolInput(lastToolUse['input']) : activity.lastToolSummary,
    latestReplyLine:
      entry['isSidechain'] === true || isSynthetic
        ? activity.latestReplyLine
        : (replyLineOf(message) ?? activity.latestReplyLine),
    toolCalls: activity.toolCalls + toolUses.length,
    turnEnded,
    interrupted: false,
    openQuestionId: turnEnded ? null : (questionAskedIn(toolUses) ?? activity.openQuestionId),
  };
}

function applyUser(activity: AgentSessionActivity, entry: TranscriptEntry): AgentSessionActivity {
  const prompt = typedPrompt(entry);
  const started = backgroundTaskStartedBy(entry, timestampOf(entry));
  return {
    ...activity,
    backgroundTasks:
      started === null ? activity.backgroundTasks : [...activity.backgroundTasks, started].slice(-MAX_BACKGROUND_TASKS),
    lastEventAt: timestampOf(entry) ?? activity.lastEventAt,
    lastPrompt: prompt ?? activity.lastPrompt,
    interrupted: isInterruptNote(entry),
    latestReplyLine:
      entry['isSidechain'] !== true && (prompt !== null || answers(entry, activity.openQuestionId))
        ? null
        : activity.latestReplyLine,
    turnEnded: prompt === null ? entry['toolEndsTurn'] === true || activity.turnEnded : false,
    openQuestionId: prompt !== null || answers(entry, activity.openQuestionId) ? null : activity.openQuestionId,
  };
}

const INTERRUPT_NOTE = /^\[Request interrupted\b/;

/** Whether `entry` is the note Claude Code writes when the person interrupts a turn, such as with Esc. */
function isInterruptNote(entry: TranscriptEntry): boolean {
  const content = recordAt(entry, 'message')?.['content'];
  if (typeof content === 'string') return INTERRUPT_NOTE.test(content.trim());
  return (
    Array.isArray(content) &&
    content.some(
      (block) =>
        isRecord(block) &&
        block['type'] === 'text' &&
        typeof block['text'] === 'string' &&
        INTERRUPT_NOTE.test(block['text'].trim()),
    )
  );
}

/**
 * What a step of Claude's says to the person, on one line: the first question of a question it asks, or else the last
 * line of its text, without markdown's heading, list and quote marks, its bold stars or its code ticks. `null` when it
 * says neither.
 */
function replyLineOf(message: TranscriptEntry | null): string | null {
  const blocks = contentBlocks(message);
  const question = blocks.findLast((block) => block['type'] === 'tool_use' && block['name'] === QUESTION_TOOL);
  const questions = recordAt(question ?? {}, 'input')?.['questions'];
  const asked = Array.isArray(questions) && isRecord(questions[0]) ? stringAt(questions[0], 'question') : null;
  if (asked !== null && asked.trim() !== '') return truncate(asked);
  const text = blocks
    .filter((block) => block['type'] === 'text' && typeof block['text'] === 'string')
    .map((block) => block['text'] as string)
    .join('\n');
  const lastLine = text
    .split('\n')
    .map((line) =>
      line
        .replace(/^\s*(?:#{1,6}\s+|[-*+]\s+|>\s*|\d+[.)]\s+)/, '')
        .replace(/\*\*|`/g, '')
        .trim(),
    )
    .findLast((line) => line !== '');
  return lastLine === undefined ? null : truncate(lastLine);
}

/** The id of the question to the person among a step's tool calls, or `null` when it asks none. */
function questionAskedIn(toolUses: readonly TranscriptEntry[]): string | null {
  const question = toolUses.findLast((toolUse) => toolUse['name'] === QUESTION_TOOL);
  return stringAt(question ?? null, 'id');
}

/** Whether `entry` holds the result of the tool call `toolUseId`. */
function answers(entry: TranscriptEntry, toolUseId: string | null): boolean {
  if (toolUseId === null) return false;
  const content = recordAt(entry, 'message')?.['content'];
  return (
    Array.isArray(content) &&
    content.some((block) => isRecord(block) && block['type'] === 'tool_result' && block['tool_use_id'] === toolUseId)
  );
}

/** The tokens in context, or `null` when the usage records none: a reply recording zero tokens isn't a real one. */
function contextTokensOf(usage: TranscriptEntry | null): number | null {
  if (usage === null) return null;
  const counts = ['input_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens'].map((key) => usage[key]);
  const total = counts.reduce<number>((sum, count) => sum + (typeof count === 'number' ? count : 0), 0);
  return total > 0 ? total : null;
}

/** Drops the background tasks a completion notice in `entry` names. */
function finishBackgroundTasks(activity: AgentSessionActivity, entry: TranscriptEntry): AgentSessionActivity {
  if (activity.backgroundTasks.length === 0) return activity;
  const finished = idsFinishedBy(entry);
  return finished.size === 0
    ? activity
    : { ...activity, backgroundTasks: withoutTasks(activity.backgroundTasks, finished) };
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

/**
 * `text` without the blocks the harness adds to a turn, such as system reminders, and with pasted text kept as
 * the person pasted it, trimmed.
 */
export function withoutHarnessBlocks(text: string): string {
  return text
    .split(PASTED_PARTS)
    .map((part, index) => (index % 2 === 1 ? part.trim() : part.replace(INJECTED_BLOCK, '')))
    .join('')
    .trim();
}

/** `text` without what the person pasted into it, leaving what they typed and what the harness added. */
export function withoutPastedText(text: string): string {
  return text.replace(PASTED_BLOCK, '');
}

/** A prompt's summary: what the person wrote themselves, or what they pasted when they wrote nothing else. */
function cleanPrompt(text: string): string | null {
  const ownWords = withoutPastedText(text).replace(INJECTED_BLOCK, '').trim();
  const summary = ownWords === '' ? withoutHarnessBlocks(text) : ownWords;
  return summary === '' ? null : truncate(summary);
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

/** What Herdr says, when it can say: `null` for a session it doesn't run, isn't answering about, or can't read. */
export function knownHerdrStatus(herdrStatus: HerdrAgentStatus | null): HerdrAgentStatus | null {
  return herdrStatus === 'unknown' ? null : herdrStatus;
}

/** Whether Claude Code's own status says the session is at rest: idle, or idle with background shells running. */
export function isClaudeStatusIdle(status: string | null): boolean {
  return status === 'idle' || status === 'shell';
}

/**
 * A running session's state, from one source (ADR 0070): for a session Herdr runs, what Herdr says, working while it
 * works or waits at a prompt; otherwise Claude Code's own status, busy working, idle or `shell` (idle, with background
 * shells running) idle. For versions that write no status, or say it waits, working means a prompt or reply in the
 * last 30 seconds whose turn hasn't ended; any other status is idle.
 */
export function agentSessionState(
  record: Pick<AgentSessionRecord, 'status'>,
  activity: Pick<AgentSessionActivity, 'lastEventAt' | 'turnEnded'>,
  now: number,
  herdrStatus: HerdrAgentStatus | null = null,
): AgentSessionState {
  const herdr = knownHerdrStatus(herdrStatus);
  if (herdr !== null) return herdr === 'working' || herdr === 'blocked' ? 'working' : 'idle';
  if (record.status === 'busy') return 'working';
  if (record.status !== null && record.status !== 'waiting') return 'idle';
  const recentlyActive = activity.lastEventAt !== null && now - activity.lastEventAt < UNKNOWN_STATUS_ACTIVE_WINDOW_MS;
  return recentlyActive && !activity.turnEnded ? 'working' : 'idle';
}

/** A subagent's state: done once it says so, quiet after `staleMs` without writes. */
export function subagentState(input: { finished: boolean; idleMs: number; staleMs: number }): SubagentState {
  if (input.finished) return 'done';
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

/** Whether `folder` is `parent` or inside it. Both are absolute paths. */
function isWithin(folder: string, parent: string): boolean {
  const base = parent.replace(/\/+$/, '');
  return folder === base || folder.startsWith(`${base}/`);
}

/**
 * The project a session works in after Claude's latest change of folder: `root`, the repository holding that folder,
 * when it is where the session started or inside it; else the project it worked in before. So an agent started in a
 * parent folder takes the project it moves into, while one started inside a project keeps its folder's name, and
 * looking into a folder outside any repository or a repository elsewhere, such as Claude's own config, doesn't
 * rename it.
 */
export function nextProjectFolder(
  startedIn: string | null,
  root: string | null,
  previous: string | null,
): string | null {
  if (root === null || startedIn === null) return previous;
  return isWithin(root, startedIn) ? root : previous;
}

/** The folder a session works in now: its project, else where the session started. */
export function workingFolder({
  record,
  projectFolder,
}: Pick<AgentSession, 'record' | 'projectFolder'>): string | null {
  return projectFolder ?? record.cwd;
}

/**
 * Names sessions by the project folder they work in now, such as `mboard`, so the person can tell which agent is
 * which. A session started in a parent folder takes the name of the project Claude moves into. A Claude
 * app session runs in a scratch folder, so it keeps its chat title. Sessions that would share a name, such as agents
 * started in the projects folder (ADR 0030), go by their chat titles when each has its own, else by the name with the
 * start of their session id after it, such as `mboard #3172`.
 */
export function labelAgentSessions<Session extends Pick<AgentSession, 'record' | 'projectFolder'>>(
  sessions: readonly Session[],
): (Session & { label: string })[] {
  const counts = countsOf(sessions.map((session) => baseLabel(session)));
  const nameCounts = countsOf(sessions.flatMap(({ record }) => (record.name === null ? [] : [record.name])));
  const hasOwnName = (name: string | null): name is string =>
    name !== null && nameCounts.get(name) === 1 && !counts.has(name);
  return sessions.map((session) => {
    const { record } = session;
    const base = baseLabel(session);
    if ((counts.get(base) ?? 0) <= 1) return { ...session, label: base };
    return { ...session, label: hasOwnName(record.name) ? record.name : `${base} #${record.sessionId.slice(0, 4)}` };
  });
}

function countsOf(labels: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const label of labels) counts.set(label, (counts.get(label) ?? 0) + 1);
  return counts;
}

function baseLabel(session: Pick<AgentSession, 'record' | 'projectFolder'>): string {
  const { record } = session;
  const fallback = record.name ?? record.sessionId.slice(0, 8);
  const cwd = workingFolder(session);
  if (record.entrypoint === 'claude-desktop' || cwd === null) return fallback;
  const folder = cwd.replace(/\/+$/, '').split('/').at(-1);
  return folder === undefined || folder === '' ? fallback : folder;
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
 * Working sessions first, then idle, each newest first by when it started. The order within a state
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
