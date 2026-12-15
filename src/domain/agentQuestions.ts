/**
 * The questions Claude asks the person with its question tool, as the chat drawer shows them, and how the terminal's
 * question prompt is told apart and answered. These are the pure rules.
 */

/** One answer Claude offers to a question. */
export interface ChatQuestionOption {
  label: string;
  description: string | null;
}

/** One question Claude asks, with the answers it offers. The person can always write their own instead. */
export interface ChatQuestion {
  /** A short tag for the question, such as "Auth method". */
  header: string | null;
  question: string;
  options: ChatQuestionOption[];
  /** Whether the person may pick several answers. */
  isMultiSelect: boolean;
}

/** The name of the tool Claude Code asks the person questions with. */
export const QUESTION_TOOL_NAME = 'AskUserQuestion';

/**
 * The most answers a question can offer and still be picked by number: the digits 1 to 9 cover them and the row
 * where the person writes their own.
 */
export const MAX_PICKABLE_OPTIONS = 8;

/** The longest answer the person can write to a question, in characters. */
export const MAX_QUESTION_ANSWER_LENGTH = 2_000;

/** The most questions a call can ask for the chat to show its review step, and so the most answers that step lists. */
export const MAX_REVIEWED_ANSWERS = 20;

/** The longest answer a review step can list, as the terminal shows it, in characters. */
export const MAX_REVIEWED_ANSWER_LENGTH = 10_000;

type Entry = Readonly<Record<string, unknown>>;

function isRecord(value: unknown): value is Entry {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function textOf(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

function optionOf(value: unknown): ChatQuestionOption[] {
  if (!isRecord(value)) return [];
  const label = textOf(value['label']);
  return label === null ? [] : [{ label, description: textOf(value['description']) }];
}

function questionOf(value: unknown): ChatQuestion[] {
  if (!isRecord(value)) return [];
  const question = textOf(value['question']);
  if (question === null) return [];
  const options = Array.isArray(value['options']) ? value['options'].flatMap(optionOf) : [];
  return [{ header: textOf(value['header']), question, options, isMultiSelect: value['multiSelect'] === true }];
}

/** The questions in a question tool call's input, or `null` when it holds none it can show. */
export function readQuestions(input: unknown): ChatQuestion[] | null {
  if (!isRecord(input) || !Array.isArray(input['questions'])) return null;
  const questions = input['questions'].flatMap(questionOf);
  return questions.length === 0 ? null : questions;
}

/**
 * The person's answers as Claude Code records them beside the tool's result, by question, or `null` when it recorded
 * none, as when the person declined.
 */
export function readAnswers(toolUseResult: unknown): Record<string, string> | null {
  if (!isRecord(toolUseResult) || !isRecord(toolUseResult['answers'])) return null;
  const answers = Object.entries(toolUseResult['answers']).flatMap(([question, answer]): [string, string][] =>
    typeof answer === 'string' ? [[question.trim(), answer]] : [],
  );
  return answers.length === 0 ? null : Object.fromEntries(answers);
}

/** `text` as letters and digits only, lowercased, so a terminal's wrapping, borders and spacing don't matter. */
function comparable(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

/** How much of an answer's label is compared, since the terminal may cut a long one short. */
const OPTION_PREFIX_LENGTH = 24;
/**
 * How much of a question must show right above its answers when the terminal shows only part of it, so a few common
 * words before a numbered list don't pass for it.
 */
const MIN_VISIBLE_QUESTION = 24;

/** Each answer's row as the terminal lists it, its number then its label's start, without spacing. */
function optionRows(question: ChatQuestion): string[] {
  return question.options.map(
    (option, index) => `${index + 1}${comparable(option.label).slice(0, OPTION_PREFIX_LENGTH)}`,
  );
}

/** Whether `rows` all show in `shown` in order from `from` on. */
function isListedFrom(rows: readonly string[], shown: string, from: number): boolean {
  let cursor = from;
  return rows.every((row) => {
    const found = shown.indexOf(row, cursor);
    cursor = found + row.length;
    return found >= 0;
  });
}

/** Where each list of `rows`, in order, starts in `shown`. */
function listStarts(rows: readonly string[], shown: string): number[] {
  const [firstRow] = rows;
  if (firstRow === undefined) return [];
  const starts: number[] = [];
  for (let at = shown.indexOf(firstRow); at >= 0; at = shown.indexOf(firstRow, at + 1)) {
    if (isListedFrom(rows, shown, at)) starts.push(at);
  }
  return starts;
}

/** How much of a question shows right above a list of its answers: all of it, part of it, or none. */
type Shown = 'whole' | 'part' | 'none';

/**
 * How much of the question `text` shows right above the list starting at `listAt`: all of it; its end as the first
 * thing on the screen, when its start has scrolled off the top; or its start, when the terminal cut its end short.
 * A part counts only when it is long enough. Anchoring to the list and to the screen's top keeps a question that only
 * starts or ends like another, or one quoted in Claude's text, from passing for the prompt.
 */
function shownAbove(text: string, shown: string, listAt: number): Shown {
  const before = shown.slice(0, listAt);
  if (before.endsWith(text)) return 'whole';
  const needed = Math.min(text.length, MIN_VISIBLE_QUESTION);
  if (before.length >= needed && text.endsWith(before)) return 'part';
  for (let length = text.length - 1; length >= needed; length -= 1) {
    if (before.endsWith(text.slice(0, length))) return 'part';
  }
  return 'none';
}

/**
 * Which of `questions` the terminal `screen` shows as its prompt now, or `null` when it shows none of them, as at a
 * permission prompt or the screen where the person reviews their answers. A question counts where its text shows
 * right above each of its answers, numbered in order: all of it, or, when the screen shows only part of it, enough of
 * its end at the top of the screen or of its start cut short. So a question quoted in Claude's text above the prompt,
 * one listed among the answers to review, and one whose text only appears inside another's, don't. The lowest prompt
 * wins; where it fits several questions, one shown whole wins over one shown in part, and when that still leaves more
 * than one, none counts, since the screen can't tell them apart.
 */
export function questionShownOn(questions: readonly ChatQuestion[], screen: string): number | null {
  const shown = comparable(screen);
  const matches = questions.flatMap((question, index) => {
    const text = comparable(question.question);
    if (text === '') return [];
    return listStarts(optionRows(question), shown).flatMap((listAt) => {
      const amount = shownAbove(text, shown, listAt);
      return amount === 'none' ? [] : [{ index, listAt, isWhole: amount === 'whole' }];
    });
  });
  const lowest = Math.max(-1, ...matches.map((match) => match.listAt));
  const atLowest = matches.filter((match) => match.listAt === lowest);
  const whole = atLowest.filter((match) => match.isWhole);
  const candidates = new Set((whole.length > 0 ? whole : atLowest).map((match) => match.index));
  return candidates.size === 1 ? ([...candidates][0] ?? null) : null;
}

/** The person's answers to a call's questions as the terminal lists them before they submit them. */
export interface QuestionReview {
  /** Each question's answer in the call's order, as the terminal lists it, or `null` where it isn't answered yet. */
  answers: (string | null)[];
  /** The number of the row that submits the answers. */
  submitNumber: number;
}

const SUBMIT_ROW = /^\s*(?:❯\s*)?(\d)\.\s+Submit answers\s*$/u;
const CANCEL_ROW = /^\s*(?:❯\s*)?\d\.\s+Cancel\s*$/u;
const KEYS_HINT_START = '↑/↓';
const TAB_BAR_END = 'Submit';
const NOT_ANSWERED = 'Not answered';

function isBlank(line: string | undefined): boolean {
  return line === undefined || line.trim() === '';
}

function indentOf(line: string): number {
  return line.length - line.trimStart().length;
}

/** Whether the tab bar above a review lists `headers` in order, then Submit, as the tabs Claude Code shows. */
function isTabBarOf(line: string, headers: readonly string[]): boolean {
  const tabs = line.trim();
  if (!tabs.endsWith(TAB_BAR_END)) return false;
  let cursor = 0;
  return headers.every((header) => {
    const found = tabs.indexOf(header, cursor);
    cursor = found + header.length;
    return found >= 0;
  });
}

/**
 * Reads the answer rows `block` lists for `headers`, in order: each tag's row at the tab bar's indent, `tagIndent`,
 * and the lines a long answer wraps onto indented to where its answer starts. Any other line, or a tag out of order,
 * means the rows aren't these questions' answers.
 */
function answersOf(block: readonly string[], headers: readonly string[], tagIndent: number): (string | null)[] | null {
  const answers: string[][] = [];
  let answerColumn = -1;
  for (const line of block) {
    const indent = indentOf(line);
    const label = `${headers[answers.length] ?? ''}:`;
    if (indent === tagIndent && answers.length < headers.length && line.trimStart().startsWith(label)) {
      const afterLabel = line.slice(indent + label.length);
      answerColumn = indent + label.length + indentOf(afterLabel);
      answers.push([afterLabel.trim()]);
    } else if (indent === answerColumn && answers.length > 0) {
      answers.at(-1)?.push(line.trim());
    } else {
      return null;
    }
  }
  if (answers.length !== headers.length) return null;
  return answers.map((parts) => {
    const answer = parts.join(' ').trim();
    return answer === NOT_ANSWERED ? null : answer;
  });
}

/**
 * The step after a call's last question, where the terminal lists the person's answers by each question's tag and
 * offers to submit or cancel them, as Claude Code 2.1 shows it for a call of two or more questions; or `null` when
 * the screen doesn't show it for these questions. From the bottom up it must be: the keys hint and nothing else below
 * the Submit and Cancel rows, so a prompt below, or a step quoted in Claude's text, can't pass for it; one row for each of the call's tags in order, and the
 * lines their answers wrap onto; and above them the tab bar naming the same tags, so another call's review, or one
 * quoted in Claude's text, doesn't count. A call with a question that has no tag can't be told apart, so none counts.
 */
export function reviewShownOn(questions: readonly ChatQuestion[], screen: string): QuestionReview | null {
  const headers = questions.flatMap((question) => (question.header === null ? [] : [question.header]));
  const isReviewable = questions.length >= 2 && questions.length <= MAX_REVIEWED_ANSWERS;
  if (!isReviewable || headers.length !== questions.length) return null;
  const lines = screen.split('\n');
  const submitAt = lines.findLastIndex((line) => SUBMIT_ROW.test(line));
  if (submitAt < 0) return null;
  const submitNumber = Number(SUBMIT_ROW.exec(lines[submitAt] ?? '')?.[1]);
  const [cancelRow, ...below] = lines.slice(submitAt + 1).filter((line) => !isBlank(line));
  const [hint, ...rest] = below;
  const isOnlyHintBelow = hint !== undefined && hint.trim().startsWith(KEYS_HINT_START) && rest.length === 0;
  if (cancelRow === undefined || !CANCEL_ROW.test(cancelRow) || !isOnlyHintBelow) return null;
  let blockEnd = submitAt;
  while (blockEnd > 0 && isBlank(lines[blockEnd - 1])) blockEnd -= 1;
  let blockStart = blockEnd;
  while (blockStart > 0 && !isBlank(lines[blockStart - 1])) blockStart -= 1;
  let tabBarAt = blockStart - 1;
  while (tabBarAt >= 0 && isBlank(lines[tabBarAt])) tabBarAt -= 1;
  const tabBar = lines[tabBarAt];
  if (tabBar === undefined || !isTabBarOf(tabBar, headers)) return null;
  const answers = answersOf(lines.slice(blockStart, blockEnd), headers, indentOf(tabBar));
  return answers === null ? null : { answers, submitNumber };
}

/** Whether a question's answers can be picked from the chat: one answer each, few enough to pick by number. */
export function isQuestionPickable(question: ChatQuestion): boolean {
  return !question.isMultiSelect && question.options.length <= MAX_PICKABLE_OPTIONS;
}

/**
 * Whether a question that takes several answers can be answered from the chat: few enough answers that each one's
 * digit ticks it (ADR 0049).
 */
export function isQuestionTickable(question: ChatQuestion): boolean {
  return question.isMultiSelect && question.options.length > 0 && question.options.length <= MAX_PICKABLE_OPTIONS;
}

/**
 * Whether the card can offer tick boxes for `question` on `screen`: it takes several answers, few enough to tick by
 * digit, and the terminal shows its ticks as mboard can read them, so Next can't be refused for a layout it doesn't
 * know (ADR 0049).
 */
export function canTickOn(question: ChatQuestion, screen: string): boolean {
  return isQuestionTickable(question) && ticksShownOn(question, screen) !== null;
}

/** A question that takes several answers as the terminal shows it: which answers are ticked, and where its cursor is. */
export interface TicksShown {
  /** Whether each of Claude's answers is ticked, in its order. */
  ticked: boolean[];
  /** Whether the row for one's own answer is ticked, as once the person has typed one at the terminal. */
  isOwnTicked: boolean;
  /**
   * The row the cursor is on, counted from 1: each of Claude's answers, then the row for one's own, then the row that
   * moves on, Next or Submit. `null` when no row shows it.
   */
  cursorRow: number | null;
}

const TICK_ROW = /^\s*(❯\s*)?(\d)\.\s+\[([^\]]*)\]\s+(.*?)\s*$/u;
const CONFIRM_ROW = /^\s*(❯\s*)?(?:Next|Submit)\s*$/u;

/**
 * The ticks of `question`, a question that takes several answers, as the terminal `screen` lists them in its
 * lowest prompt, as Claude Code 2.1 shows it, or `null` when it doesn't show them. From the bottom up it must be: the
 * keys hint and nothing else; the row that moves on, Next or Submit; the row for one's own answer, numbered after
 * Claude's; and each of Claude's answers, numbered in order down from the last, its label's start matching, read
 * with the lines it wraps onto, and the lines of its description between. A tick is any mark between the brackets.
 */
export function ticksShownOn(question: ChatQuestion, screen: string): TicksShown | null {
  const lines = screen.split('\n').filter((line) => !isBlank(line));
  const hintAt = lines.length - 1;
  if (!(lines[hintAt] ?? '').trim().startsWith(KEYS_HINT_START)) return null;
  const confirm = CONFIRM_ROW.exec(lines[hintAt - 1] ?? '');
  if (confirm === null) return null;
  const optionCount = question.options.length;
  const ticked = question.options.map(() => false);
  let isOwnTicked = false;
  let cursorRow: number | null = confirm[1] === undefined ? null : optionCount + 2;
  let expected = optionCount + 1;
  let below: string[] = [];
  for (let at = hintAt - 2; at >= 0 && expected >= 1; at -= 1) {
    const line = lines[at] ?? '';
    const row = TICK_ROW.exec(line);
    if (row === null) {
      below = [line, ...below];
      continue;
    }
    if (Number(row[2]) !== expected) return null;
    const isTicked = (row[3] ?? '').trim() !== '';
    if (expected === optionCount + 1) {
      isOwnTicked = isTicked;
    } else {
      const label = comparable(question.options[expected - 1]?.label ?? '').slice(0, OPTION_PREFIX_LENGTH);
      if (!comparable([row[4] ?? '', ...below].join(' ')).startsWith(label)) return null;
      ticked[expected - 1] = isTicked;
    }
    if (row[1] !== undefined) cursorRow = expected;
    expected -= 1;
    below = [];
  }
  return expected === 0 ? { ticked, isOwnTicked, cursorRow } : null;
}

/**
 * The digits that tick and untick `question`'s answers so that just the ones at `wanted` are ticked, from the ticks
 * the terminal shows: one digit for each answer whose tick must change, in order.
 */
export function digitsToTick(ticked: readonly boolean[], wanted: readonly number[]): number[] {
  const want = new Set(wanted);
  return ticked.flatMap((isTicked, index) => (isTicked === want.has(index) ? [] : [index + 1]));
}

/**
 * How the person answers a question: by picking one of Claude's answers, by ticking several of them where it takes
 * several (ADR 0049), in their own words, or by declining it, as Esc does in the terminal (ADR 0042). At the review
 * step of a call of several questions, they submit the answers the card showed them, as the terminal listed them, or
 * decline the call (ADR 0044).
 */
export type QuestionChoice =
  | { kind: 'option'; index: number }
  | { kind: 'options'; indexes: number[] }
  | { kind: 'own'; text: string }
  | { kind: 'decline' }
  | { kind: 'submit'; answers: (string | null)[] };

/** An answer to one of the questions in a question tool call, as the chat sends it to main. */
export interface QuestionAnswerRequest {
  /** The question tool call's id, so an answer can't land on a later question the person never saw. */
  toolUseId: string;
  /** Which of the call's questions it answers, or the call's question count for its review step (ADR 0044). */
  questionIndex: number;
  choice: QuestionChoice;
}
