/**
 * The conversation of an agent session as the chat drawer shows it (ADR 0027): the person's messages, Claude's
 * replies, and a line per tool call, read from the session's transcript. These are the pure rules.
 */
import { summariseToolInput, withoutHarnessBlocks } from './agentSessions';

/** One line of the conversation. `id` is stable across reads, so a view can key on it. */
export type ChatEntry =
  | { kind: 'you'; id: string; text: string; at: number | null }
  | { kind: 'claude'; id: string; text: string; at: number | null }
  | { kind: 'tool'; id: string; name: string; summary: string | null; at: number | null }
  | { kind: 'compacted'; id: string; at: number | null };

/** The most lines kept: the latest, since the drawer is for what's going on now. */
export const MAX_CHAT_ENTRIES = 200;

/** The longest message the chat sends, in characters. */
export const MAX_CHAT_MESSAGE_LENGTH = 20_000;

type Entry = Readonly<Record<string, unknown>>;

function isRecord(value: unknown): value is Entry {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function timeOf(entry: Entry): number | null {
  const parsed = typeof entry['timestamp'] === 'string' ? Date.parse(entry['timestamp']) : Number.NaN;
  return Number.isNaN(parsed) ? null : parsed;
}

function blocksOf(entry: Entry): Entry[] {
  const message = entry['message'];
  const content = isRecord(message) ? message['content'] : undefined;
  if (typeof content === 'string') return [{ type: 'text', text: content }];
  return Array.isArray(content) ? content.filter(isRecord) : [];
}

function idOf(entry: Entry, index: number): string {
  const uuid = typeof entry['uuid'] === 'string' ? entry['uuid'] : `${String(entry['timestamp'])}`;
  return `${uuid}:${index}`;
}

const BASH_INPUT = /<bash-input>([\s\S]*?)<\/bash-input>/;
const BASH_OUTPUT = /<bash-(stdout|stderr)>/;
const COMMAND_NAME = /<command-name>([\s\S]*?)<\/command-name>/;
const COMMAND_ARGS = /<command-args>([\s\S]*?)<\/command-args>/;
const INTERRUPTED = /^\[Request interrupted\b/;

/**
 * What the person sent, as they would recognise it: a shell command as `!cmd`, a Claude Code command as
 * `/name args`, and anything else without what the harness added, pasted text kept. `null` for a turn that is
 * only the harness's, such as a shell command's output or the note Claude Code leaves when a turn is interrupted.
 */
function sentText(raw: string): string | null {
  if (BASH_OUTPUT.test(raw) || INTERRUPTED.test(raw.trim())) return null;
  const shell = BASH_INPUT.exec(raw)?.[1]?.trim();
  if (shell !== undefined) return shell === '' ? null : `!${shell}`;
  const command = COMMAND_NAME.exec(raw)?.[1]?.trim();
  if (command !== undefined && command !== '') {
    const args = COMMAND_ARGS.exec(raw)?.[1]?.trim() ?? '';
    return args === '' ? command : `${command} ${args}`;
  }
  const text = withoutHarnessBlocks(raw);
  return text === '' ? null : text;
}

function textOfBlocks(blocks: readonly Entry[]): string {
  return blocks
    .filter((block) => block['type'] === 'text' && typeof block['text'] === 'string')
    .map((block) => block['text'] as string)
    .join('\n\n');
}

/** A message the person sent while Claude was busy, recorded when Claude Code hands it over. */
function queuedPrompt(entry: Entry): string | null {
  const attachment = entry['attachment'];
  if (entry['type'] !== 'attachment' || !isRecord(attachment)) return null;
  if (attachment['type'] !== 'queued_command' || attachment['commandMode'] !== 'prompt') return null;
  const prompt = attachment['prompt'];
  if (typeof prompt === 'string') return prompt;
  return Array.isArray(prompt) ? textOfBlocks(prompt.filter(isRecord)) : null;
}

/**
 * What the person sent in a transcript entry, typed or queued while Claude was busy, or `null` for an entry that
 * isn't a message of theirs, such as a tool result, a note or a compaction summary.
 */
export function sentMessageOf(entry: unknown): string | null {
  if (!isRecord(entry) || entry['isSidechain'] === true) return null;
  const queued = queuedPrompt(entry);
  if (queued !== null) return sentText(queued);
  if (entry['type'] !== 'user' || entry['isMeta'] === true || entry['isCompactSummary'] === true) return null;
  const blocks = blocksOf(entry);
  if (blocks.some((block) => block['type'] === 'tool_result')) return null;
  return sentText(textOfBlocks(blocks));
}

/** What Claude said in a transcript entry, outside side chains, or `null` when it said nothing. */
export function replyTextOf(entry: unknown): string | null {
  if (!isRecord(entry) || entry['type'] !== 'assistant' || entry['isSidechain'] === true) return null;
  const text = blocksOf(entry)
    .filter((block) => block['type'] === 'text' && typeof block['text'] === 'string')
    .map((block) => (block['text'] as string).trim())
    .filter((part) => part !== '')
    .join('\n\n');
  return text === '' ? null : text;
}

function linesOf(entry: Entry): ChatEntry[] {
  if (entry['isSidechain'] === true) return [];
  const at = timeOf(entry);
  if (entry['type'] === 'system' && entry['subtype'] === 'compact_boundary') {
    return [{ kind: 'compacted', id: idOf(entry, 0), at }];
  }
  if (entry['type'] === 'user' || entry['type'] === 'attachment') {
    const text = sentMessageOf(entry);
    return text === null ? [] : [{ kind: 'you', id: idOf(entry, 0), text, at }];
  }
  if (entry['type'] !== 'assistant') return [];
  return blocksOf(entry).flatMap((block, index): ChatEntry[] => {
    if (block['type'] === 'text' && typeof block['text'] === 'string' && block['text'].trim() !== '') {
      return [{ kind: 'claude', id: idOf(entry, index), text: block['text'].trim(), at }];
    }
    if (block['type'] === 'tool_use' && typeof block['name'] === 'string') {
      return [
        { kind: 'tool', id: idOf(entry, index), name: block['name'], summary: summariseToolInput(block['input']), at },
      ];
    }
    return [];
  });
}

/**
 * Folds newly appended transcript entries, oldest first, into the conversation so far, keeping the latest
 * `MAX_CHAT_ENTRIES` lines. Returns a new list and never changes its inputs.
 */
export function foldChat(previous: readonly ChatEntry[], entries: readonly unknown[]): ChatEntry[] {
  const added = entries.flatMap((entry) => (isRecord(entry) ? linesOf(entry) : []));
  if (added.length === 0) return [...previous];
  return [...previous, ...added].slice(-MAX_CHAT_ENTRIES);
}

/** How far the reading of a handoff note has got: whether the ask was seen, and what Claude has replied since. */
export interface HandoffNoteReading {
  isAsked: boolean;
  parts: readonly string[];
}

export const NO_HANDOFF_NOTE: HandoffNoteReading = { isAsked: false, parts: [] };

const normalised = (text: string): string => text.replace(/\s+/g, ' ').trim();

/**
 * Reads newly appended transcript entries, oldest first, for Claude's handoff note: everything Claude says after
 * the person's message that is exactly `ask`. A later sight of the ask starts the note again. Pure: returns a new
 * reading.
 */
export function readHandoffNote(
  reading: HandoffNoteReading,
  entries: readonly unknown[],
  ask: string,
): HandoffNoteReading {
  const target = normalised(ask);
  let next = reading;
  for (const entry of entries) {
    const sent = sentMessageOf(entry);
    if (sent !== null && normalised(sent) === target) {
      next = { isAsked: true, parts: [] };
      continue;
    }
    const reply = next.isAsked ? replyTextOf(entry) : null;
    if (reply !== null) next = { isAsked: true, parts: [...next.parts, reply] };
  }
  return next;
}

/** The note read so far, or `null` before Claude has written any of it. */
export function handoffNoteOf(reading: HandoffNoteReading): string | null {
  return reading.parts.length === 0 ? null : reading.parts.join('\n\n');
}

const TAB = 0x09;
const NEWLINE = 0x0a;
const DELETE = 0x7f;

function isControlCharacter(character: string): boolean {
  const code = character.charCodeAt(0);
  return (code < 0x20 && code !== TAB && code !== NEWLINE) || code === DELETE;
}

/** Whether `text` holds a control character other than a newline or a tab, which a terminal would act on. */
export function hasControlCharacters(text: string): boolean {
  return [...text].some(isControlCharacter);
}

/** `text` without control characters other than newlines and tabs. */
export function withoutControlCharacters(text: string): string {
  return [...text].filter((character) => !isControlCharacter(character)).join('');
}

/** What Herdr says a coding agent in a pane is doing. `blocked` is waiting at an approval or a question. */
export type HerdrAgentStatus = 'idle' | 'working' | 'blocked' | 'done' | 'unknown';

/** The keys the chat may press in an agent's terminal: enough to pick an answer and to interrupt, nothing more. */
export const CHAT_KEYS = ['esc', 'enter', 'up', 'down', 'tab', '1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;
export type ChatKey = (typeof CHAT_KEYS)[number];

/** What the chat can ask of a session besides a message: shrink its context, empty it, or hand off and empty it. */
export const CHAT_COMMANDS = ['compact', 'clear', 'handoff'] as const;
export type ChatCommand = (typeof CHAT_COMMANDS)[number];

/** Where a handoff has got to: Claude writing its note, the session being cleared, or the note being sent on. */
export type HandoffStage = 'writing' | 'clearing' | 'continuing';

/** The chat drawer's picture of one session (ADR 0027). */
export interface AgentChatSnapshot {
  key: string;
  entries: ChatEntry[];
  /** What Herdr says the session is doing, or `null` when it doesn't run in Herdr and can only be read. */
  status: HerdrAgentStatus | null;
  /** What the session's terminal shows while it is blocked, so the person can answer from mboard. */
  screen: string | null;
  handoff: HandoffStage | null;
  /** The session the conversation goes on in after a clear or a handoff, once its pane runs a new one. */
  continuedAs: string | null;
  /** Something the person should know that no request of theirs is waiting to hear, such as a handoff that failed. */
  notice: string | null;
}
