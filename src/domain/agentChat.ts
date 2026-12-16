/**
 * The conversation of an agent session as the chat drawer shows it (ADR 0027): the person's messages, Claude's
 * replies, and a line per tool call, read from the session's transcript. These are the pure rules.
 */
import {
  QUESTION_TOOL_NAME,
  questionShownOn,
  readAnswers,
  readQuestions,
  reviewShownOn,
  type ChatQuestion,
  type QuestionReview,
} from './agentQuestions';
import type { QuestionHookStatus } from './questionHook';
import { summariseToolInput, withoutHarnessBlocks, withoutPastedText } from './agentSessions';

/** How the person answered Claude's questions: with their answers by question, or by declining them. */
export type ChatQuestionAnswer = { kind: 'answered'; answers: Readonly<Record<string, string>> } | { kind: 'declined' };

/** Claude asking the person questions with its question tool, and their answer once they gave one. */
export interface ChatQuestionEntry {
  kind: 'question';
  id: string;
  /** The tool call's id, which its result names. */
  toolUseId: string | null;
  questions: ChatQuestion[];
  answer: ChatQuestionAnswer | null;
  at: number | null;
}

/** One line of the conversation. `id` is stable across reads, so a view can key on it. */
export type ChatEntry =
  | { kind: 'you'; id: string; text: string; at: number | null }
  | { kind: 'claude'; id: string; text: string; at: number | null }
  | { kind: 'tool'; id: string; name: string; summary: string | null; at: number | null }
  | ChatQuestionEntry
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
  const typed = withoutPastedText(raw);
  if (BASH_OUTPUT.test(typed) || INTERRUPTED.test(typed.trim())) return null;
  const shell = BASH_INPUT.exec(typed)?.[1]?.trim();
  if (shell !== undefined) return shell === '' ? null : `!${shell}`;
  const command = COMMAND_NAME.exec(typed)?.[1]?.trim();
  if (command !== undefined && command !== '') {
    const args = COMMAND_ARGS.exec(typed)?.[1]?.trim() ?? '';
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
    const questions = block['name'] === QUESTION_TOOL_NAME ? readQuestions(block['input']) : null;
    if (block['type'] === 'tool_use' && questions !== null) {
      const toolUseId = typeof block['id'] === 'string' ? block['id'] : null;
      return [{ kind: 'question', id: idOf(entry, index), toolUseId, questions, answer: null, at }];
    }
    if (block['type'] === 'tool_use' && typeof block['name'] === 'string') {
      return [
        { kind: 'tool', id: idOf(entry, index), name: block['name'], summary: summariseToolInput(block['input']), at },
      ];
    }
    return [];
  });
}

/** How a tool result answers a question: declined when it is an error, else with the answers recorded beside it. */
function answerOf(entry: Entry, result: Entry): ChatQuestionAnswer {
  if (result['is_error'] === true) return { kind: 'declined' };
  return { kind: 'answered', answers: readAnswers(entry['toolUseResult']) ?? {} };
}

/** The ids of the tool calls `entry` returns results for, by id. */
function toolResultsOf(entry: Entry): Map<string, Entry> {
  const results = new Map<string, Entry>();
  if (entry['type'] !== 'user' || entry['isSidechain'] === true) return results;
  for (const block of blocksOf(entry)) {
    if (block['type'] === 'tool_result' && typeof block['tool_use_id'] === 'string') {
      results.set(block['tool_use_id'], block);
    }
  }
  return results;
}

/**
 * Folds newly appended transcript entries, oldest first, into the conversation so far, keeping the latest
 * `MAX_CHAT_ENTRIES` lines: each question Claude asks with its question tool is marked answered, or declined, once
 * its result comes. Returns a new list and never changes its inputs.
 */
export function foldChat(previous: readonly ChatEntry[], entries: readonly unknown[]): ChatEntry[] {
  const lines = [...previous];
  const unanswered = new Map<string, number>();
  lines.forEach((line, index) => {
    if (line.kind === 'question' && line.answer === null && line.toolUseId !== null)
      unanswered.set(line.toolUseId, index);
  });
  for (const entry of entries) {
    if (!isRecord(entry)) continue;
    for (const line of linesOf(entry)) {
      if (line.kind === 'question' && line.toolUseId !== null) unanswered.set(line.toolUseId, lines.length);
      lines.push(line);
    }
    if (unanswered.size === 0) continue;
    for (const [toolUseId, result] of toolResultsOf(entry)) {
      const index = unanswered.get(toolUseId);
      const line = index === undefined ? undefined : lines[index];
      if (index === undefined || line?.kind !== 'question') continue;
      lines[index] = { ...line, answer: answerOf(entry, result) };
      unanswered.delete(toolUseId);
    }
  }
  return lines.slice(-MAX_CHAT_ENTRIES);
}

/**
 * The question calls Claude is waiting on the person to answer, oldest first: each with no answer yet that Claude
 * made since it last wrote to the person, as it writes nothing more until they are answered. Claude can make several
 * in one message, and Claude Code shows them one at a time (ADR 0063).
 */
export function openQuestionsOf(entries: readonly ChatEntry[]): ChatQuestionEntry[] {
  const lastWritten = entries.findLastIndex((entry) => entry.kind === 'claude' || entry.kind === 'compacted');
  return entries
    .slice(lastWritten + 1)
    .filter(
      (entry): entry is ChatQuestionEntry =>
        entry.kind === 'question' && entry.answer === null && entry.toolUseId !== null,
    );
}

/** An open question call the terminal shows now, at one of its questions or at its review step. */
export interface ShownQuestion {
  entry: ChatQuestionEntry;
  toolUseId: string;
  /** Which of the entry's questions the terminal shows now, or the entry's question count at its review step. */
  activeIndex: number;
  /** What the terminal shows: one of the questions, or the review step listing their answers (ADR 0044). */
  step: { kind: 'question'; question: ChatQuestion } | { kind: 'review'; review: QuestionReview };
}

/** Where the terminal shows `entry`'s questions on `screen`: one of them, its review step, or `null` for neither. */
function shownStepOf(entry: ChatQuestionEntry, toolUseId: string, screen: string): ShownQuestion | null {
  const { questions } = entry;
  const activeIndex = questionShownOn(questions, screen);
  const question = activeIndex === null ? undefined : questions[activeIndex];
  if (activeIndex !== null && question !== undefined) {
    return { entry, toolUseId, activeIndex, step: { kind: 'question', question } };
  }
  const review = reviewShownOn(questions, screen);
  return review === null ? null : { entry, toolUseId, activeIndex: questions.length, step: { kind: 'review', review } };
}

/**
 * The open question call the terminal shows on `screen`, at one of its questions or its review step, by the rules
 * of ADR 0034 and ADR 0044, whichever order the calls were made in (ADR 0063). `null` when it shows none of them, or
 * when more than one could be it, so an answer never lands on a call the person didn't see.
 */
export function shownQuestionOf(entries: readonly ChatEntry[], screen: string): ShownQuestion | null {
  const shown = openQuestionsOf(entries).flatMap((entry) => {
    const step = entry.toolUseId === null ? null : shownStepOf(entry, entry.toolUseId, screen);
    return step === null ? [] : [step];
  });
  return shown.length === 1 ? (shown[0] ?? null) : null;
}

/**
 * How far the reading of a handoff note has got: `waiting` for the ask, Claude `writing`, its turn ended with the
 * note `written` (more blocks of that last message may follow), the note `final` once anything else follows it,
 * `abandoned` when the turn was interrupted or the person sent something else, or `failed` when the turn ended in a
 * reply Claude Code wrote itself, such as an API error or a usage limit.
 */
export type HandoffNoteState = 'waiting' | 'writing' | 'written' | 'final' | 'abandoned' | 'failed';

/** A handoff note as read so far: its state, Claude's text since its last tool call, and the message that ended it. */
export interface HandoffNoteReading {
  state: HandoffNoteState;
  parts: readonly string[];
  /** The id of the message that ended Claude's turn, whose later blocks still belong to the note. */
  endedBy: string | null;
}

export const NO_HANDOFF_NOTE: HandoffNoteReading = { state: 'waiting', parts: [], endedBy: null };

const SYNTHETIC_MODEL = '<synthetic>';
const TOOL_CALLS = new Set(['tool_use', 'server_tool_use']);

const normalised = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** Whether an entry is the note Claude Code leaves when the person interrupts a turn. */
function isInterruptNote(entry: Entry): boolean {
  if (entry['type'] !== 'user') return false;
  return INTERRUPTED.test(withoutPastedText(textOfBlocks(blocksOf(entry))).trim());
}

/** Whether an assistant entry is one Claude Code wrote itself, such as an API error or a usage limit. */
function isSyntheticReply(entry: Entry): boolean {
  const message = entry['message'];
  return entry['isApiErrorMessage'] === true || (isRecord(message) && message['model'] === SYNTHETIC_MODEL);
}

/** The message an assistant entry is a block of: its message id, else the API request it came from. */
function messageIdOf(entry: Entry): string | null {
  const message = entry['message'];
  if (isRecord(message) && typeof message['id'] === 'string') return message['id'];
  return typeof entry['requestId'] === 'string' ? entry['requestId'] : null;
}

/** Whether an entry hands Claude something new to work on: anything from the person or the harness but a tool result. */
function isNewInput(entry: Entry): boolean {
  if (entry['type'] === 'attachment') return true;
  if (entry['type'] !== 'user') return false;
  return !blocksOf(entry).some((block) => block['type'] === 'tool_result');
}

function readReply(reading: HandoffNoteReading, entry: Entry): HandoffNoteReading {
  if (isSyntheticReply(entry)) return { state: 'failed', parts: [], endedBy: null };
  let parts = [...reading.parts];
  for (const block of blocksOf(entry)) {
    if (typeof block['type'] === 'string' && TOOL_CALLS.has(block['type'])) parts = [];
    if (block['type'] === 'text' && typeof block['text'] === 'string' && block['text'].trim() !== '') {
      parts.push(block['text'].trim());
    }
  }
  const message = entry['message'];
  const hasEndedTurn = isRecord(message) && message['stop_reason'] === 'end_turn';
  if (!hasEndedTurn) return { state: 'writing', parts, endedBy: null };
  return { state: 'written', parts, endedBy: reading.endedBy ?? messageIdOf(entry) };
}

/**
 * Reads one entry once the turn has ended: blocks of the same last message still count, and keep the note written;
 * anything else Claude or the harness adds ends it.
 */
function readAfterTurn(reading: HandoffNoteReading, entry: Entry): HandoffNoteReading {
  const isSameMessage =
    entry['type'] === 'assistant' && reading.endedBy !== null && messageIdOf(entry) === reading.endedBy;
  if (isSameMessage) {
    const next = readReply(reading, entry);
    return next.state === 'failed' ? next : { ...next, state: 'written', endedBy: reading.endedBy };
  }
  if (entry['type'] === 'assistant' || isNewInput(entry)) return { ...reading, state: 'final' };
  return reading;
}

/**
 * Reads newly appended transcript entries, oldest first, for Claude's handoff note: what Claude says after the
 * person's message that is exactly `ask`, from its last tool call to the end of its turn, so a preamble before it
 * looked around is left out. Claude Code writes a message one block per entry, so the blocks of the message that
 * ended the turn all count; whatever Claude or the harness adds after them, such as a turn a background task's
 * notice starts, doesn't. An interrupt or any other message from the person, before or after the note, abandons it,
 * since `/clear` would wipe what they started; a reply Claude Code wrote itself fails it. A later sight of the ask starts it again. Pure: returns a new reading.
 */
export function readHandoffNote(
  reading: HandoffNoteReading,
  entries: readonly unknown[],
  ask: string,
): HandoffNoteReading {
  const target = normalised(ask);
  let next = reading;
  for (const entry of entries) {
    if (!isRecord(entry) || entry['isSidechain'] === true) continue;
    const sent = sentMessageOf(entry);
    const isPersonsInput = sent !== null || isInterruptNote(entry);
    if (sent !== null && normalised(sent) === target) {
      next = { state: 'writing', parts: [], endedBy: null };
    } else if (next.state === 'waiting' || next.state === 'abandoned' || next.state === 'failed') {
      continue;
    } else if (isPersonsInput) {
      next = { state: 'abandoned', parts: [], endedBy: null };
    } else if (next.state === 'final') {
      continue;
    } else if (next.state === 'written') {
      next = readAfterTurn(next, entry);
    } else if (entry['type'] === 'assistant') {
      next = readReply(next, entry);
    }
  }
  return next;
}

/** Whether Claude's turn has ended, with or without a note in it. */
export function hasTurnEnded(reading: HandoffNoteReading): boolean {
  return reading.state === 'written' || reading.state === 'final';
}

/** The note, once Claude's turn has ended with one written, else `null`. */
export function handoffNoteOf(reading: HandoffNoteReading): string | null {
  const hasEnded = reading.state === 'written' || reading.state === 'final';
  return hasEnded && reading.parts.length > 0 ? reading.parts.join('\n\n') : null;
}

const TAB = 0x09;
const NEWLINE = 0x0a;
const DELETE = 0x7f;
const LAST_C1_CONTROL = 0x9f;

function isControlCharacter(character: string): boolean {
  const code = character.charCodeAt(0);
  return (code < 0x20 && code !== TAB && code !== NEWLINE) || (code >= DELETE && code <= LAST_C1_CONTROL);
}

/**
 * Whether `text` holds a control character other than a newline or a tab, C0 or C1, which a terminal would act on.
 */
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

/** The digits the chat offers at a prompt whose rows it can't count, as at most permission prompts. */
const DEFAULT_ROW_COUNT = 3;
const MAX_ROW_COUNT = 9;
const NUMBERED_ROW = /^[\s│|]*[❯>›]?\s*([1-9])\.\s/u;

/**
 * How many numbered rows the prompt at the bottom of a terminal `screen` offers: counted from the last row numbered 1,
 * through each next number in order, with any lines between, such as an answer's description. A list in Claude's text
 * above the prompt doesn't count, since the prompt's own first row comes after it. Three when no row shows.
 */
export function promptRowCount(screen: string): number {
  const numbers = screen.split('\n').map((line) => Number(NUMBERED_ROW.exec(line)?.[1] ?? 0));
  const first = numbers.lastIndexOf(1);
  if (first < 0) return DEFAULT_ROW_COUNT;
  let count = 1;
  for (const number of numbers.slice(first + 1)) {
    if (number === count + 1) count += 1;
    else if (number !== 0) break;
  }
  return Math.min(count, MAX_ROW_COUNT);
}

const PROMPT_FOOTER = /esc to\s+cancel\s*$/i;
const WORKING_HINT = /to interrupt/i;
const RULE = /^\s*─{8,}\s*$/u;
const CURSOR = '❯';

/** The screen's lines that hold something, trailing spaces trimmed. */
function filledLines(screen: string): string[] {
  return screen
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line.trim() !== '');
}

/**
 * Whether `screen` shows one of Claude Code's prompts waiting on the person, by its own evidence at the bottom of the
 * screen, where Claude Code draws its prompts: the screen ends with a prompt's keys hint, ending in "esc to cancel",
 * which a narrow pane may wrap onto two lines, with the cursor on a row above it, below the last rule Claude Code draws. Claude Code's input box, whose cursor is the
 * same glyph, ends with its mode line instead, as does a turn under way, which says "esc to interrupt"; and a prompt
 * quoted higher up, in Claude's text or a tool's output, isn't at the bottom (ADR 0064).
 */
export function isPromptShownOn(screen: string): boolean {
  const lines = filledLines(screen);
  const last = lines.at(-1);
  const footer = lines.slice(-2).join(' ');
  if (last === undefined || WORKING_HINT.test(last) || !PROMPT_FOOTER.test(footer)) return false;
  const lastRule = lines.findLastIndex((line) => RULE.test(line));
  return lines.slice(lastRule + 1).some((line) => line.trimStart().startsWith(CURSOR));
}

/**
 * The part of `screen` a prompt is drawn in: the lines below the last rule Claude Code draws, so two prompts can be
 * told apart by what they ask, whatever else the screen shows (ADR 0064).
 */
export function promptPartOf(screen: string): string {
  const lines = filledLines(screen);
  const lastRule = lines.findLastIndex((line) => RULE.test(line));
  return lines.slice(lastRule + 1).join('\n');
}

/** The digit keys that pick each of a prompt's rows, one per row the `screen` shows. */
export function promptDigitKeys(screen: string): ChatKey[] {
  return CHAT_KEYS.filter((key) => /^[1-9]$/.test(key)).slice(0, promptRowCount(screen));
}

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
  /** Whether Herdr answers: when it doesn't, the session is read only until it does, keeping what was typed. */
  isHerdrAnswering: boolean;
  /**
   * The message carrying a handoff note that couldn't be sent to the fresh session after a clear, so the person can
   * send it themselves, or `null`.
   */
  unsentNote: string | null;
  /**
   * Whether the session's Claude profile runs the question hook, which shows a question Claude asks on its own as a
   * card (ADR 0040), or `null` before it is known.
   */
  questionHook: QuestionHookStatus | null;
}
