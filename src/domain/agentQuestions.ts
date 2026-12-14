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

/**
 * Whether the question's start has scrolled off the top of the terminal, leaving its end as the first thing the screen
 * shows, with each of its answers, in order, right under it. Enough of the end must show that a few common words
 * don't pass for it. Anchoring to the screen's top keeps a question whose end only repeats another's, or one quoted
 * in Claude's text, from passing for the prompt.
 */
function isEndShownAtTop(text: string, rows: readonly string[], shown: string): boolean {
  const [firstRow] = rows;
  if (firstRow === undefined) return false;
  const needed = Math.min(text.length, MIN_VISIBLE_QUESTION_END);
  for (let at = shown.indexOf(firstRow); at >= 0 && at <= text.length; at = shown.indexOf(firstRow, at + 1)) {
    if (at >= needed && text.endsWith(shown.slice(0, at)) && isListedFrom(rows, shown, at)) return true;
  }
  return false;
}

/**
 * Which of `questions` the terminal `screen` shows as its prompt now, or `null` when it shows none of them, as at a
 * permission prompt or the screen where the person reviews their answers. A question counts where its text is
 * followed by each of its answers, numbered in order, so a question quoted in Claude's text above the prompt, or
 * listed among the answers to review, doesn't; when several do, the one lowest on the screen wins. Failing that, a
 * long question whose start has scrolled off the top counts by its end, as the first thing on the screen, right above
 * its answers; when that fits more than one, as when they end alike, none counts, since the screen can't tell them
 * apart.
 */
export function questionShownOn(questions: readonly ChatQuestion[], screen: string): number | null {
  const shown = comparable(screen);
  const prompts = questions.map((question) => ({ text: comparable(question.question), rows: optionRows(question) }));
  const answerable = prompts.map(({ text, rows }) => text !== '' && rows.length > 0);
  let bestIndex: number | null = null;
  let bestStart = -1;
  for (const [index, { text, rows }] of prompts.entries()) {
    const start = answerable[index] ? startShownFrom(text, rows, shown) : -1;
    if (start > bestStart) {
      bestIndex = index;
      bestStart = start;
    }
  }
  if (bestIndex !== null) return bestIndex;
  const cutOff = prompts.flatMap(({ text, rows }, index) =>
    answerable[index] && isEndShownAtTop(text, rows, shown) ? [index] : [],
  );
  return cutOff.length === 1 ? (cutOff[0] ?? null) : null;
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
