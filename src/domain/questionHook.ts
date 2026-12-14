/**
 * The question hook (ADR 0040): a Claude Code `PreToolUse` hook that saves each question Claude asks with its
 * question tool to a file in mboard's inbox the moment it is asked, since Claude Code writes a question asked on its
 * own to the transcript only once it is answered. These are the pure rules: the hook's command, adding it to a Claude
 * settings file, and reading what it saved.
 */
import type { ChatEntry, ChatQuestionEntry } from './agentChat';
import { QUESTION_TOOL_NAME, readQuestions, type ChatQuestion } from './agentQuestions';

/** A word in the hook's command that marks it as mboard's, so it can be found again and replaced, never doubled. */
export const QUESTION_HOOK_MARKER = 'mboard-question-hook';

/** How long Claude Code gives the hook, in seconds. It only copies a few kilobytes to a file. */
export const QUESTION_HOOK_TIMEOUT_SECONDS = 5;

/** The longest saved question mboard reads, in bytes. A question tool call's input is a few kilobytes. */
export const MAX_ASKED_QUESTION_BYTES = 256 * 1024;

/** The prefix of the files the hook saves. */
export const ASKED_QUESTION_FILE_PREFIX = 'q.';

/** Whether the question hook is in a Claude profile's settings, or its settings can't be read to tell. */
export type QuestionHookStatus = 'on' | 'off' | 'unreadable';

/** Why the question hook couldn't be added to a settings file. */
export class QuestionHookSettingsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'QuestionHookSettingsError';
  }
}

type Settings = Readonly<Record<string, unknown>>;

function isRecord(value: unknown): value is Settings {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** `text` quoted for a POSIX shell, so any folder name stays one word. */
function shellQuoted(text: string): string {
  return `'${text.replaceAll("'", `'\\''`)}'`;
}

/**
 * The hook's shell command: copy what Claude Code sends on stdin to a new private file in `inbox`, and when that
 * fails, read it to the end all the same. It sends nothing to stdout or stderr and always exits 0, so it can never
 * block, change or slow the question, and needs nothing beyond a POSIX shell.
 */
export function questionHookCommand(inbox: string): string {
  const folder = shellQuoted(inbox);
  const template = shellQuoted(`${inbox}/${ASKED_QUESTION_FILE_PREFIX}XXXXXX`);
  return [
    `: ${QUESTION_HOOK_MARKER}`,
    'exec >/dev/null 2>&1',
    'umask 077',
    `{ mkdir -p ${folder} && file="$(mktemp ${template})" && cat > "$file"; } || cat`,
    'exit 0',
  ].join('; ');
}

function isOurHook(hook: unknown): boolean {
  return isRecord(hook) && typeof hook['command'] === 'string' && hook['command'].includes(QUESTION_HOOK_MARKER);
}

function preToolUseGroups(settings: Settings): unknown[] {
  const hooks = settings['hooks'];
  if (hooks === undefined) return [];
  if (!isRecord(hooks)) throw new QuestionHookSettingsError('Its "hooks" setting isn’t an object.');
  const groups = hooks['PreToolUse'];
  if (groups === undefined) return [];
  if (!Array.isArray(groups)) throw new QuestionHookSettingsError('Its "hooks.PreToolUse" setting isn’t a list.');
  return groups;
}

/** Whether `settings` already run exactly `command` before Claude's question tool. */
export function hasQuestionHook(settings: unknown, command: string): boolean {
  if (!isRecord(settings)) return false;
  try {
    return preToolUseGroups(settings).some(
      (group) =>
        isRecord(group) &&
        group['matcher'] === QUESTION_TOOL_NAME &&
        Array.isArray(group['hooks']) &&
        group['hooks'].some((hook) => isRecord(hook) && hook['command'] === command),
    );
  } catch {
    return false;
  }
}

/**
 * Whether `settings` run exactly `command` before Claude's question tool: `on`, `off` when the hook can be added, or
 * `unreadable` when the settings aren't laid out as Claude Code expects, so setting up would refuse to change them.
 */
export function questionHookStatusOf(settings: unknown, command: string): QuestionHookStatus {
  if (hasQuestionHook(settings, command)) return 'on';
  try {
    withQuestionHook(settings, command);
    return 'off';
  } catch (error) {
    if (error instanceof QuestionHookSettingsError) return 'unreadable';
    throw error;
  }
}

/** `group` without mboard's hook, or `null` when nothing of the person's own is left in it. */
function withoutOurHook(group: unknown): unknown {
  if (!isRecord(group) || !Array.isArray(group['hooks']) || !group['hooks'].some(isOurHook)) return group;
  const hooks = group['hooks'].filter((hook) => !isOurHook(hook));
  return hooks.length === 0 ? null : { ...group, hooks };
}

/**
 * `settings` with the question hook running `command` before Claude's question tool, replacing any earlier copy of
 * mboard's hook and keeping everything else as it was. Settings with no file yet are `undefined`.
 *
 * @throws QuestionHookSettingsError when the settings aren't an object, or their hooks aren't laid out as Claude Code
 * expects, so a file mboard doesn't understand is never overwritten.
 */
export function withQuestionHook(settings: unknown, command: string): Record<string, unknown> {
  const current = settings ?? {};
  if (!isRecord(current)) throw new QuestionHookSettingsError('The file doesn’t hold a JSON object.');
  const kept = preToolUseGroups(current)
    .map(withoutOurHook)
    .filter((group) => group !== null);
  const ours = {
    matcher: QUESTION_TOOL_NAME,
    hooks: [{ type: 'command', command, timeout: QUESTION_HOOK_TIMEOUT_SECONDS }],
  };
  const hooks = isRecord(current['hooks']) ? current['hooks'] : {};
  return { ...current, hooks: { ...hooks, PreToolUse: [...kept, ours] } };
}

/** A question Claude asked, as the question hook saved it when Claude asked it. */
export interface AskedQuestion {
  sessionId: string;
  toolUseId: string;
  questions: ChatQuestion[];
}

function textOf(value: unknown): string | null {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

/** The question in what the hook saved, or `null` when it isn't one from Claude's question tool that can be shown. */
export function readAskedQuestion(payload: unknown): AskedQuestion | null {
  if (!isRecord(payload) || payload['tool_name'] !== QUESTION_TOOL_NAME) return null;
  const sessionId = textOf(payload['session_id']);
  const toolUseId = textOf(payload['tool_use_id']);
  const questions = readQuestions(payload['tool_input']);
  if (sessionId === null || toolUseId === null || questions === null) return null;
  return { sessionId, toolUseId, questions };
}

/** What setting up the question hook did: the settings files it is now in, and those it couldn't be added to. */
export interface QuestionHookSetup {
  added: string[];
  failed: { file: string; reason: string }[];
}

/**
 * The conversation's entries with the question the hook saw Claude ask, at the end, while the transcript doesn't
 * hold that tool call yet. Once it does, the transcript's own entry stands for it.
 */
export function withAskedQuestion(entries: readonly ChatEntry[], asked: AskedQuestion | null): ChatEntry[] {
  if (asked === null || isInConversation(entries, asked.toolUseId)) return [...entries];
  const entry: ChatQuestionEntry = {
    kind: 'question',
    id: `asked:${asked.toolUseId}`,
    toolUseId: asked.toolUseId,
    questions: asked.questions,
    answer: null,
    at: null,
  };
  return [...entries, entry];
}

/** Whether the conversation, as read from the transcript, holds the question tool call `toolUseId`. */
export function isInConversation(entries: readonly ChatEntry[], toolUseId: string): boolean {
  return entries.some((entry) => entry.kind === 'question' && entry.toolUseId === toolUseId);
}
