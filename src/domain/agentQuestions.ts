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

/** How much of a question's or an answer's start is compared, since the terminal may cut a long one short. */
const QUESTION_PREFIX_LENGTH = 80;
const OPTION_PREFIX_LENGTH = 24;
/**
 * How much of a question's end must show right above its answers when its start has scrolled off the top of the
 * terminal, so a few common words before a numbered list don't pass for it.
 */
const MIN_VISIBLE_QUESTION_END = 24;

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

/**
 * Where the prompt starts when the question's text shows whole or with its end cut short: the last showing of its
 * start that each of its answers follows in order. `-1` when there is none.
 */
function startShownFrom(text: string, rows: readonly string[], shown: string): number {
  const start = text.slice(0, QUESTION_PREFIX_LENGTH);
  for (let at = shown.lastIndexOf(start); at >= 0; at = at === 0 ? -1 : shown.lastIndexOf(start, at - 1)) {
    if (isListedFrom(rows, shown, at + start.length)) return at;
  }
  return -1;
}

/** How many characters of `text`'s end `before` ends with. */
function visibleEndLength(text: string, before: string): number {
  for (let length = Math.min(text.length, before.length); length > 0; length -= 1) {
    if (before.endsWith(text.slice(-length))) return length;
  }
  return 0;
}

/**
 * Where the prompt starts when the question's start has scrolled off the top of the terminal: the last list of its
 * answers, in order, right under enough of the question's end. `-1` when there is none.
 */
function endShownFrom(text: string, rows: readonly string[], shown: string): number {
  const [firstRow] = rows;
  if (firstRow === undefined) return -1;
  const needed = Math.min(text.length, MIN_VISIBLE_QUESTION_END);
  for (let at = shown.lastIndexOf(firstRow); at >= 0; at = at === 0 ? -1 : shown.lastIndexOf(firstRow, at - 1)) {
    if (!isListedFrom(rows, shown, at)) continue;
    const visible = visibleEndLength(text, shown.slice(0, at));
    if (visible >= needed) return at - visible;
  }
  return -1;
}

/**
 * Where in `shown` the prompt for `question` starts: where its text, or the part of it still on the screen, shows
 * above each of its answers' numbers and labels, in order, as the terminal lists them under it. `-1` when the screen
 * shows no such prompt.
 */
function promptStart(question: ChatQuestion, shown: string): number {
  const text = comparable(question.question);
  if (text === '' || question.options.length === 0) return -1;
  const rows = optionRows(question);
  return Math.max(startShownFrom(text, rows, shown), endShownFrom(text, rows, shown));
}

/**
 * Which of `questions` the terminal `screen` shows as its prompt now, or `null` when it shows none of them, as at a
 * permission prompt or the screen where the person reviews their answers. A question counts only where its text, or
 * as much of its end as the screen still shows when a long one has scrolled off the top, is followed by each of its
 * answers, numbered in order, so a question quoted in Claude's text above the prompt, or
 * listed among the answers to review, doesn't. When several do, the one lowest on the screen wins.
 */
export function questionShownOn(questions: readonly ChatQuestion[], screen: string): number | null {
  const shown = comparable(screen);
  let bestIndex: number | null = null;
  let bestStart = -1;
  for (const [index, question] of questions.entries()) {
    const start = promptStart(question, shown);
    if (start > bestStart) {
      bestIndex = index;
      bestStart = start;
    }
  }
  return bestIndex;
}

/** Whether a question's answers can be picked from the chat: one answer each, few enough to pick by number. */
export function isQuestionPickable(question: ChatQuestion): boolean {
  return !question.isMultiSelect && question.options.length <= MAX_PICKABLE_OPTIONS;
}

/** How the person answers a question: by picking one of Claude's answers, or in their own words. */
export type QuestionChoice = { kind: 'option'; index: number } | { kind: 'own'; text: string };

/** An answer to one of the questions in a question tool call, as the chat sends it to main. */
export interface QuestionAnswerRequest {
  /** The question tool call's id, so an answer can't land on a later question the person never saw. */
  toolUseId: string;
  /** Which of the call's questions it answers. */
  questionIndex: number;
  choice: QuestionChoice;
}
