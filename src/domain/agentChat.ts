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

/** Which of several panes reporting one session counts, the most pressing first (ADR 0070). */
const HERDR_STATUS_PRIORITY: readonly HerdrAgentStatus[] = ['blocked', 'working', 'idle', 'done', 'unknown'];

/**
 * The agent Herdr runs the session `sessionId` in: when several panes report it, as a stale pane beside a resumed
 * one, the one doing the most pressing thing, then the first, so every view picks the same one (ADR 0070).
 */
export function herdrAgentForSession<T extends { sessionId: string | null; status: HerdrAgentStatus }>(
  agents: readonly T[],
  sessionId: string,
): T | null {
  const panes = agents.filter((agent) => agent.sessionId === sessionId);
  const rank = (agent: T): number => HERDR_STATUS_PRIORITY.indexOf(agent.status);
  return panes.reduce<T | null>((best, pane) => (best === null || rank(pane) < rank(best) ? pane : best), null);
}

/** What Herdr says each session it runs is doing, by Claude Code session id, one pane per session as above. */
export function herdrStatusesBySession(
  agents: readonly { sessionId: string | null; status: HerdrAgentStatus }[],
): Map<string, HerdrAgentStatus> {
  const sessionIds = new Set(agents.flatMap((agent) => (agent.sessionId === null ? [] : [agent.sessionId])));
  return new Map(
    [...sessionIds].flatMap((sessionId) => {
      const agent = herdrAgentForSession(agents, sessionId);
      return agent === null ? [] : [[sessionId, agent.status] as const];
    }),
  );
}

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
/**
 * A rule with the session's title in it, as Claude Code draws over the input box once the session is named: dashes
 * either side, as few as a narrow pane leaves.
 */
const TITLED_RULE = /^\s*─+\s+\S.*?\s+─+\s*$/u;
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

const MENU_BORDER = /^\s*(?:─{8,}|▔{8,})\s*$/u;
/** The top border Claude Code draws over a menu that takes the input box's place. */
const MENU_TOP_BORDER = /^\s*▔{8,}\s*$/u;
/** The first row of the input box: its cursor, or `!` in bash mode. */
const INPUT_ROW = /^\s*[❯>!]/u;
/** What a menu shows when it has a search box to type into. */
const SEARCH_BOX = /⌕|\btype to\b/iu;
/** Ctrl chords never pressed in a terminal, whatever a hint says: they interrupt, quit or suspend Claude Code. */
const DENIED_CHORDS: readonly string[] = ['ctrl+c', 'ctrl+d', 'ctrl+z'];
/** The input box's own hints, which its mode line may show: cycling modes and interrupting a turn. */
const INPUT_BOX_ACTIONS = /^(?:cycle|interrupt)\b/iu;
/** The most characters the chat types into a menu at once, as into its search box (ADR 0068). */
export const MAX_TERMINAL_TEXT_LENGTH = 200;
/** A keys hint that closes or backs out of something, as a menu's does; the input box's says "esc to interrupt". */
const BACK_OUT_HINT = /esc to\s+(?!interrupt)\w/i;
/** The most lines a keys hint at the bottom of a menu wraps onto in a narrow pane. */
const MAX_HINT_LINES = 3;
/** The most lines of a menu with no border the drawer shows. */
const MAX_MENU_LINES = 20;
const HINT_SEGMENT = /^(.+?)\s+to\s+(.+)$/u;

/**
 * Whether Claude Code's input box is at the bottom of `screen`, as it is whenever Claude Code is at rest or working:
 * a rule, which holds the session's title once it is named, the `❯` row (or `!` in bash mode) with any draft under it, even a draft holding a rule, a rule, then lines
 * such as the status and mode lines, none a menu's keys hint. Anything else there, such as a menu a command opened
 * or a question, is something else the terminal shows (ADR 0068).
 */
export function isInputBoxShownOn(screen: string): boolean {
  const lines = filledLines(screen);
  const last = lines.findLastIndex((line) => RULE.test(line));
  if (last === -1) return false;
  const hasOpening = lines
    .slice(0, last)
    .some((line, index) => isInputBoxTopRule(line) && INPUT_ROW.test(lines[index + 1] ?? ''));
  return hasOpening && !lines.slice(last + 1).some(isMenuHintLine);
}

/** Whether `line` is the input box's top rule: plain, or with the session's title in it. */
function isInputBoxTopRule(line: string): boolean {
  return RULE.test(line) || TITLED_RULE.test(line);
}

/** Whether `line` is a menu's keys hint, or part of one that closes something, rather than the input box's own. */
function isMenuHintLine(line: string): boolean {
  if (BACK_OUT_HINT.test(line)) return true;
  const hints = knownHintsIn(line.trim());
  return hints !== null && hints.some(({ action }) => !INPUT_BOX_ACTIONS.test(action));
}

/** The keys the chat may press in a menu the terminal shows, besides typing: Claude Code's ctrl chords among them. */
export const TERMINAL_NAMED_KEYS = [...CHAT_KEYS, 'left', 'right', 'shift+tab', 'space', 'backspace'] as const;
export type TerminalKey = (typeof TERMINAL_NAMED_KEYS)[number] | `ctrl+${string}`;

const CTRL_CHORD = /^ctrl\+[a-z]$/;

/**
 * Whether `value` is a key the chat may press in a menu: a named key, or Ctrl with a lower-case letter, but never one
 * that interrupts, quits or suspends Claude Code.
 */
export function isTerminalKey(value: unknown): value is TerminalKey {
  if (typeof value !== 'string' || DENIED_CHORDS.includes(value)) return false;
  return (TERMINAL_NAMED_KEYS as readonly string[]).includes(value) || CTRL_CHORD.test(value);
}

/** A key a menu's keys hint offers, and what the hint says it does, such as `enter` to "resume". */
export interface TerminalKeyHint {
  key: TerminalKey;
  action: string;
}

/**
 * What the terminal shows in place of Claude Code's input box, as when a command such as `/resume` or `/model` opens a
 * menu (ADR 0068): the menu's part of the screen, its keys hint and the keys that hint offers.
 */
export interface TerminalOverlay {
  /** The whole screen it was read from, which an action sends back so main can check the menu still shows. */
  screen: string;
  /** The lines below the menu's top border, or the bottom of the screen when it draws none. */
  part: string;
  /** The menu's first line, such as "Resume session", which with its hint tells one menu from another. */
  title: string;
  /** The keys hint at the menu's bottom, on one line, or empty when it shows none the chat can read. */
  hint: string;
  /**
   * A key for each hint the chat knows, then Esc if the hint didn't offer it; with no hint, only the arrows and Esc,
   * which move and back out but pick nothing.
   */
  keys: TerminalKeyHint[];
  /** Whether the menu shows a search box, the only place the chat types into a menu. */
  canType: boolean;
}

const KEY_NAMES: Readonly<Record<string, TerminalKey>> = {
  '↑': 'up',
  '↓': 'down',
  '←': 'left',
  '→': 'right',
  up: 'up',
  down: 'down',
  left: 'left',
  right: 'right',
  enter: 'enter',
  return: 'enter',
  '⏎': 'enter',
  esc: 'esc',
  escape: 'esc',
  tab: 'tab',
  'shift+tab': 'shift+tab',
  space: 'space',
  backspace: 'backspace',
};

const MOVING_KEYS: readonly TerminalKeyHint[] = [
  { key: 'up', action: 'move up' },
  { key: 'down', action: 'move down' },
  { key: 'left', action: 'move left' },
  { key: 'right', action: 'move right' },
  { key: 'esc', action: 'close' },
];

/** The keys a hint's key part names, such as `↑/↓` or `ctrl+a`, leaving out any the chat doesn't know. */
function keysNamedBy(keyPart: string): TerminalKey[] {
  return keyPart
    .toLowerCase()
    .split('/')
    .flatMap((piece) => (/^[↑↓←→]+$/u.test(piece) ? [...piece] : [piece.trim()]))
    .flatMap((name) => {
      const named = KEY_NAMES[name];
      if (named !== undefined) return [named];
      return isTerminalKey(name) && (CTRL_CHORD.test(name) || /^[1-9]$/.test(name)) ? [name] : [];
    });
}

/** The key hints in `text`, a keys hint on one line, or `null` when any `·`-separated part of it isn't "key to do". */
function hintsIn(text: string): TerminalKeyHint[] | null {
  const segments = text
    .split(/\s*·\s*/u)
    .map((segment) => segment.trim())
    .filter((segment) => segment !== '');
  if (segments.length === 0) return null;
  const hints: TerminalKeyHint[] = [];
  for (const segment of segments) {
    const match = HINT_SEGMENT.exec(segment);
    if (match === null) return null;
    const [, keyPart = '', action = ''] = match;
    for (const key of keysNamedBy(keyPart)) hints.push({ key, action: action.trim() });
  }
  return hints;
}

/** The key hints `text` offers, or `null` when it isn't a keys hint naming at least one key the chat knows. */
function knownHintsIn(text: string): TerminalKeyHint[] | null {
  const hints = hintsIn(text);
  return hints !== null && hints.length > 0 ? hints : null;
}

/**
 * The keys hint at the bottom of `lines` and the keys it offers. It takes the fewest bottom lines that make a hint,
 * as when a narrow pane wraps one mid-hint, then each line above that is a hint on its own, as when it wraps between
 * hints, so a row of the menu just above it is never taken for part of it.
 */
function keysHintOf(lines: readonly string[]): { hint: string; keys: TerminalKeyHint[] } {
  const joined = (count: number): string =>
    lines
      .slice(-count)
      .map((line) => line.trim())
      .join(' ');
  const most = Math.min(MAX_HINT_LINES, lines.length);
  let count = 1;
  while (count <= most && knownHintsIn(joined(count)) === null) count += 1;
  if (count > most) return { hint: '', keys: [...MOVING_KEYS] };
  while (
    count < most &&
    knownHintsIn(lines.at(-count - 1) ?? '') !== null &&
    knownHintsIn(joined(count + 1)) !== null
  ) {
    count += 1;
  }
  const hints = knownHintsIn(joined(count)) ?? [];
  const keys = hints.filter((hinted, index) => hints.findIndex(({ key }) => key === hinted.key) === index);
  const withEsc = keys.some(({ key }) => key === 'esc') ? keys : [...keys, { key: 'esc' as const, action: 'close' }];
  return { hint: joined(count), keys: withEsc };
}

/**
 * The menu the terminal shows in place of Claude Code's input box on `screen` (ADR 0068), whatever its shape: the
 * input box is missing, and the menu says so itself, by the top border Claude Code draws over it or a keys hint at
 * its bottom naming keys the chat knows. `null` while the input box shows, at a question or permission prompt, in an
 * empty read, and on any screen without that evidence, so a screen the chat can't read never locks the reply box.
 */
export function terminalOverlayOf(screen: string): TerminalOverlay | null {
  const lines = filledLines(screen);
  if (lines.length === 0 || isInputBoxShownOn(screen) || isPromptShownOn(screen)) return null;
  const border = lines.findLastIndex((line) => MENU_BORDER.test(line));
  const menu = border >= 0 && border < lines.length - 1 ? lines.slice(border + 1) : lines.slice(-MAX_MENU_LINES);
  const { hint, keys } = keysHintOf(menu);
  if (hint === '' && !lines.some((line) => MENU_TOP_BORDER.test(line))) return null;
  return {
    screen,
    part: menu.join('\n'),
    title: menu[0]?.trim() ?? '',
    hint,
    keys,
    canType: menu.some((line) => SEARCH_BOX.test(line)),
  };
}

/** The keys the terminal fallback offers while Claude is at rest: moving, picking, backing out and editing, no chords. */
export const TERMINAL_PAD_KEYS: readonly TerminalKey[] = [
  'up',
  'down',
  'left',
  'right',
  'enter',
  'esc',
  'tab',
  'space',
  'backspace',
];

/** The keys the terminal fallback offers while Claude works: moving and backing out, nothing that picks or submits. */
export const TERMINAL_MOVE_KEYS: readonly TerminalKey[] = ['up', 'down', 'left', 'right', 'esc'];

/** The most lines of the screen the terminal fallback shows, from its bottom. */
const MAX_FALLBACK_LINES = 30;

/**
 * What the drawer shows when the terminal shows something it doesn't recognise (ADR 0069): the screen as it is, with
 * the keys it may press there and whether it may type.
 */
export interface TerminalFallback {
  /** The whole screen it was read from, which an action sends back so main can check it still shows. */
  screen: string;
  /** The bottom of the screen, as the drawer shows it. */
  lines: string;
  keys: readonly TerminalKey[];
  canType: boolean;
}

/**
 * The terminal fallback for `screen` (ADR 0069), or `null` while it shows Claude Code's input box or nothing. What it
 * offers is the least that can do harm on a screen the chat can't read: on a prompt, `isPrompt` or one whose footer
 * says so, only Esc, which backs out; while Claude works, only the arrows and Esc, so nothing picks, submits or is
 * typed should it be the input box in a shape the chat doesn't know; at rest, the keypad and a line of text.
 */
export function terminalFallbackOf(
  screen: string,
  { isWorking, isPrompt }: { isWorking: boolean; isPrompt: boolean },
): TerminalFallback | null {
  const lines = filledLines(screen);
  if (lines.length === 0 || isInputBoxShownOn(screen)) return null;
  const isAtPrompt = isPrompt || isPromptShownOn(screen);
  const keys: readonly TerminalKey[] = isAtPrompt ? ['esc'] : isWorking ? TERMINAL_MOVE_KEYS : TERMINAL_PAD_KEYS;
  return {
    screen,
    lines: lines.slice(-MAX_FALLBACK_LINES).join('\n'),
    keys,
    canType: !isAtPrompt && !isWorking,
  };
}

/** Whether two reads of a terminal show exactly the same, but for trailing spaces and blank lines. */
export function isSameScreenExactly(one: string, other: string): boolean {
  return filledLines(one).join('\n') === filledLines(other).join('\n');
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
  /** The menu the session's terminal shows in place of the input box while Claude is at rest (ADR 0068), or `null`. */
  overlay: TerminalOverlay | null;
  /**
   * What the drawer shows while the session's terminal shows something it doesn't recognise, neither the input box nor
   * a menu: the screen as it is and what may be pressed or typed there (ADR 0069), or `null`.
   */
  fallback: TerminalFallback | null;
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
