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

/** What the person typed in a user entry, without what the harness added, or `null` for a tool result or a note. */
function typedText(entry: Entry): string | null {
  if (entry['isMeta'] === true) return null;
  const blocks = blocksOf(entry);
  if (blocks.some((block) => block['type'] === 'tool_result')) return null;
  const text = blocks
    .filter((block) => block['type'] === 'text' && typeof block['text'] === 'string')
    .map((block) => withoutHarnessBlocks(block['text'] as string))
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
  if (entry['type'] === 'user') {
    const text = typedText(entry);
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

/** The latest of Claude's replies in the conversation, or `null` before it has said anything. */
export function latestReply(entries: readonly ChatEntry[]): string | null {
  for (let index = entries.length - 1; index >= 0; index--) {
    const entry = entries[index];
    if (entry?.kind === 'claude') return entry.text;
  }
  return null;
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
