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
const NOT_ANSWERED = 'Not answered';

/**
 * Reads the answer row, wrapped lines and all, that ends right above line `end` of `lines` and starts with `label`.
 * The rows sit with no blank line between them, so a blank line, or the top of the screen, ends the search.
 */
function answerRowAbove(
  lines: readonly string[],
  end: number,
  label: string,
): { answer: string; start: number } | null {
  const wrapped: string[] = [];
  for (let at = end - 1; at >= 0; at -= 1) {
    const line = (lines[at] ?? '').trim();
    if (line === '') return null;
    if (line.startsWith(label)) {
      const answer = [line.slice(label.length).trim(), ...wrapped].join(' ').trim();
      return { answer, start: at };
    }
    wrapped.unshift(line);
  }
  return null;
}

/**
 * The step after a call's last question, where the terminal lists the person's answers by each question's tag and
 * offers to submit or cancel them, as Claude Code 2.1 shows it for a call of two or more questions; or `null` when
 * the screen doesn't show it for these questions. Its rows must be the call's tags in order, right above the Submit
 * and Cancel rows, so another call's review or a prompt that only looks alike doesn't count. A call with a question
 * that has no tag can't be told apart, so none counts.
 */
export function reviewShownOn(questions: readonly ChatQuestion[], screen: string): QuestionReview | null {
  if (questions.length < 2 || questions.some((question) => question.header === null)) return null;
  const lines = screen.split('\n');
  const submitAt = lines.findLastIndex((line) => SUBMIT_ROW.test(line));
  const submitNumber = Number(SUBMIT_ROW.exec(lines[submitAt] ?? '')?.[1]);
  const nextRow = lines.slice(submitAt + 1).find((line) => line.trim() !== '');
  if (submitAt < 0 || nextRow === undefined || !CANCEL_ROW.test(nextRow)) return null;
  let end = submitAt;
  while (end > 0 && (lines[end - 1] ?? '').trim() === '') end -= 1;
  const answers: (string | null)[] = [];
  for (let index = questions.length - 1; index >= 0; index -= 1) {
    const row = answerRowAbove(lines, end, `${questions[index]?.header ?? ''}:`);
    if (row === null) return null;
    answers.unshift(row.answer === NOT_ANSWERED ? null : row.answer);
    end = row.start;
  }
  return { answers, submitNumber };
}

/** Whether a question's answers can be picked from the chat: one answer each, few enough to pick by number. */
export function isQuestionPickable(question: ChatQuestion): boolean {
  return !question.isMultiSelect && question.options.length <= MAX_PICKABLE_OPTIONS;
}

/**
 * How the person answers a question: by picking one of Claude's answers, in their own words, or by declining it, as
 * Esc does in the terminal (ADR 0042). At the review step of a call of several questions, they submit their answers
 * or decline the call (ADR 0044).
 */
export type QuestionChoice =
  | { kind: 'option'; index: number }
  | { kind: 'own'; text: string }
  | { kind: 'decline' }
  | { kind: 'submit' };

/** An answer to one of the questions in a question tool call, as the chat sends it to main. */
export interface QuestionAnswerRequest {
  /** The question tool call's id, so an answer can't land on a later question the person never saw. */
  toolUseId: string;
  /** Which of the call's questions it answers, or the call's question count for its review step (ADR 0044). */
  questionIndex: number;
  choice: QuestionChoice;
}
