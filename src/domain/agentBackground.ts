/**
 * Background work an agent session started and hasn't heard back from (ADR 0026), read from what Claude Code
 * records in the transcript. These are the pure rules; the activity fold calls them entry by entry.
 */

/** One background task: a command or an agent started to run on while the session goes on. */
export interface BackgroundTask {
  /** The id of the tool call that started it. */
  toolUseId: string;
  /** Claude Code's id for the task, which TaskStop and the completion notice name. */
  taskId: string | null;
  /** The file its output goes to, whose changes show it still runs. */
  outputPath: string | null;
  /** Epoch milliseconds when it started. */
  startedAt: number | null;
}

/** The most tasks kept per session; the oldest go first. */
export const MAX_BACKGROUND_TASKS = 32;

/** How long a task's output may stand still before it no longer counts as running. */
export const BACKGROUND_TASK_SILENCE_MS = 15 * 60_000;

const NOTIFICATION_ID = /<(tool-use-id|task-id)>([^<\s]+)<\/\1>/g;
const STOPPING_TOOLS: Readonly<Record<string, string>> = { TaskStop: 'task_id', KillShell: 'shell_id' };

type Entry = Readonly<Record<string, unknown>>;

function isRecord(value: unknown): value is Entry {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

function contentOf(entry: Entry): unknown {
  return isRecord(entry['message']) ? entry['message']['content'] : undefined;
}

/**
 * The background task a tool result reports starting, if any. Claude Code records a backgrounded command's
 * `backgroundTaskId`, and an agent launched to run on as `async_launched`, in the result's `toolUseResult`, however
 * the tool was asked to run.
 */
export function backgroundTaskStartedBy(entry: Entry, startedAt: number | null): BackgroundTask | null {
  const result = entry['toolUseResult'];
  if (!isRecord(result)) return null;
  const isCommand = text(result['backgroundTaskId']) !== null;
  const isAgent = result['status'] === 'async_launched' || result['isAsync'] === true;
  if (!isCommand && !isAgent) return null;
  const content = contentOf(entry);
  const toolResult = Array.isArray(content)
    ? content.find((block) => isRecord(block) && block['type'] === 'tool_result')
    : undefined;
  const toolUseId = isRecord(toolResult) ? text(toolResult['tool_use_id']) : null;
  if (toolUseId === null) return null;
  return {
    toolUseId,
    taskId: text(result['backgroundTaskId']) ?? text(result['agentId']),
    outputPath: text(result['backgroundOutputPath']) ?? text(result['outputFile']),
    startedAt,
  };
}

/**
 * The ids a completion notice names, from a queued notice or one delivered as the person's turn. Only notice text
 * counts: a tool result that merely shows a notice, as when an agent reads a transcript, does not.
 */
export function idsFinishedBy(entry: Entry): Set<string> {
  const notices: string[] = [];
  if (entry['type'] === 'queue-operation' && typeof entry['content'] === 'string') notices.push(entry['content']);
  if (entry['type'] === 'user') {
    const content = contentOf(entry);
    if (typeof content === 'string') notices.push(content);
    if (Array.isArray(content)) {
      for (const block of content) {
        if (isRecord(block) && block['type'] === 'text' && typeof block['text'] === 'string')
          notices.push(block['text']);
      }
    }
  }
  const ids = new Set<string>();
  for (const notice of notices) {
    if (!notice.includes('task-notification')) continue;
    for (const match of notice.matchAll(NOTIFICATION_ID)) if (match[2] !== undefined) ids.add(match[2]);
  }
  return ids;
}

/** The task ids a reply's TaskStop or KillShell calls stop, which no completion notice follows. */
export function idsStoppedBy(toolUses: readonly Entry[]): Set<string> {
  const ids = new Set<string>();
  for (const block of toolUses) {
    const field = STOPPING_TOOLS[String(block['name'])];
    const input = block['input'];
    const id = field === undefined || !isRecord(input) ? null : text(input[field]);
    if (id !== null) ids.add(id);
  }
  return ids;
}

/** `tasks` without any whose tool call or task id is in `ids`. */
export function withoutTasks(tasks: readonly BackgroundTask[], ids: ReadonlySet<string>): BackgroundTask[] {
  if (ids.size === 0) return [...tasks];
  return tasks.filter((task) => !ids.has(task.toolUseId) && (task.taskId === null || !ids.has(task.taskId)));
}

/**
 * The tasks still running at `now`: one counts while it started, or its output last changed, within
 * `BACKGROUND_TASK_SILENCE_MS`. A task stopped from Claude Code's own interface leaves no trace in the transcript,
 * so this is how it eventually stops counting. `outputModifiedAt` gives an output file's last change, or `null`.
 */
export function runningBackgroundTasks(
  tasks: readonly BackgroundTask[],
  now: number,
  outputModifiedAt: (path: string) => number | null,
): BackgroundTask[] {
  return tasks.filter((task) => {
    const lastSign = Math.max(
      task.startedAt ?? 0,
      task.outputPath === null ? 0 : (outputModifiedAt(task.outputPath) ?? 0),
    );
    return now - lastSign < BACKGROUND_TASK_SILENCE_MS;
  });
}
