import { DEFAULT_AGENT_PROMPT } from './agentPrompts';
import { isCommentsChange } from './ledger';
import { COLUMNS, isStatus, type HistoryEntry, type LocalDate, type Status, type Task } from './model';
import { expandPromptTags, promptTagColumns, promptTagMeaning, promptTagsIn } from './promptTags';
import { isRecord } from './records';
import { stalenessOf, type AgeThresholds } from './staleness';
import { localDateOf } from './time';

/**
 * What **Open agent** hands its agent besides the saved prompt: the tasks in these columns, grouped by project. The
 * agent itself starts through Herdr under the profile's Claude config (ADR 0058, ADR 0061).
 */
export interface AgentSettings {
  columns: Status[];
}

export const DEFAULT_AGENT_SETTINGS: Readonly<AgentSettings> = Object.freeze<AgentSettings>({
  columns: ['Done'],
});

const NO_PROJECT_HEADING = 'No project';

/** The columns in board order, each once. */
function inBoardOrder(columns: readonly Status[]): Status[] {
  return COLUMNS.filter((column) => columns.includes(column));
}

/** The settings as they are saved: the columns in board order, each once. */
export function normaliseAgentSettings(settings: AgentSettings): AgentSettings {
  return { columns: inBoardOrder(settings.columns) };
}

/** The problem with agent settings in plain words, or `null` when they can be saved. */
export function agentSettingsProblem(settings: AgentSettings): string | null {
  if (!Array.isArray(settings.columns) || !settings.columns.every(isStatus)) {
    return `Choose columns from: ${COLUMNS.join(', ')}.`;
  }
  if (normaliseAgentSettings(settings).columns.length === 0)
    return 'Choose at least one column whose tasks the agent gets.';
  return null;
}

/**
 * Turns whatever `profiles.json` held into usable agent settings, falling back to the default columns when none are
 * usable. The terminal and command an earlier mboard kept there are dropped (ADR 0058), and a `prompt` it kept is left
 * for `legacyAgentPrompt`.
 */
export function sanitiseAgentSettings(raw: unknown): AgentSettings {
  const source = isRecord(raw) ? raw : {};
  const listed = Array.isArray(source['columns']) ? (source['columns'] as unknown[]).filter(isStatus) : [];
  return normaliseAgentSettings({ columns: listed.length > 0 ? listed : [...DEFAULT_AGENT_SETTINGS.columns] });
}

/**
 * The prompt an earlier version of mboard kept in the agent settings of `settings.json`, which the first saved
 * prompt starts from (ADR 0014). The default prompt when there is none.
 */
export function legacyAgentPrompt(rawAgentSettings: unknown): string {
  const prompt = isRecord(rawAgentSettings) ? rawAgentSettings['prompt'] : undefined;
  return typeof prompt === 'string' ? prompt : DEFAULT_AGENT_PROMPT;
}

/**
 * The columns whose tasks go with a prompt: the agent's columns from Settings, and every column the prompt's
 * column tags name (ADR 0021), in board order.
 */
export function agentColumnsFor(promptText: string, columns: readonly Status[]): Status[] {
  return inBoardOrder([...columns, ...promptTagColumns(promptText)]);
}

/** The live tasks in the agent's columns, which **Open agent** hands to the agent. */
export function tasksForAgent<T extends Pick<Task, 'status' | 'isArchived'>>(
  tasks: readonly T[],
  columns: readonly Status[],
): T[] {
  return tasks.filter((task) => !task.isArchived && columns.includes(task.status));
}

/** The columns as a phrase, for example `In progress and Done`. */
export function describeColumns(columns: readonly Status[]): string {
  const ordered = inBoardOrder(columns);
  if (ordered.length <= 1) return ordered.join('');
  return `${ordered.slice(0, -1).join(', ')} and ${ordered[ordered.length - 1]}`;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function entered(entry: HistoryEntry, column: Status): boolean {
  if (entry.ledger !== undefined) {
    return entry.ledger.changes.some(
      (change) => !isCommentsChange(change) && change.field === 'status' && change.to === column,
    );
  }
  const name = escapeRegExp(column);
  return new RegExp(`^Created in ${name}$| to ${name}$`).test(entry.text);
}

/**
 * The date a task last entered the column it is in, from its history: the latest dated entry that put it there.
 * For a task in Done, that's when it was completed. A task whose history doesn't say, for example one moved by an
 * outside edit, falls back to the date it was last updated.
 */
export function enteredColumnOn(task: Pick<Task, 'history' | 'updated' | 'status'>): LocalDate {
  const entry = task.history.findLast((candidate) => candidate.at !== '' && entered(candidate, task.status));
  return entry === undefined ? localDateOf(task.updated) : entry.at.slice(0, 10);
}

function quoted(text: string): string[] {
  return text.split('\n').map((line) => (line === '' ? '>' : `> ${line}`));
}

/** What the agent prompt needs to know about the day it is composed on. */
export interface AgentPromptContext {
  today: LocalDate;
  thresholds: AgeThresholds;
}

function workingDays(days: number): string {
  return days === 1 ? '1 working day' : `${days} working days`;
}

function columnFacts(task: Task): string[] {
  const since = enteredColumnOn(task);
  if (task.status === 'Done') return ['- Column: Done', `- Completed: ${since}`];
  return [`- Column: ${task.status}`, `- In ${task.status} since: ${since}`];
}

function ageFact(task: Task, { today, thresholds }: AgentPromptContext): string {
  const { days, tier } = stalenessOf(task, today, thresholds);
  return `- Age: ${tier}, ${workingDays(days)} since the last update`;
}

function taskBlock(task: Task, context: AgentPromptContext): string {
  const facts = [
    ...columnFacts(task),
    ageFact(task, context),
    `- Created: ${localDateOf(task.created)}`,
    ...(task.due === null ? [] : [`- Due: ${task.due}`]),
    `- File: ${task.id}`,
  ];
  const description = task.description === '' ? [] : ['', 'Description:', ...quoted(task.description)];
  const comments =
    task.comments.length === 0
      ? []
      : [
          '',
          'Comments:',
          ...task.comments.flatMap((comment) => [
            `- ${comment.at === '' ? 'Undated' : comment.at}`,
            ...quoted(comment.text).map((line) => `  ${line}`),
          ]),
        ];
  return [`### ${task.title}`, ...facts, ...description, ...comments].join('\n');
}

function byProject(tasks: readonly Task[]): Array<[string | null, Task[]]> {
  const groups = new Map<string | null, Task[]>();
  for (const task of tasks) groups.set(task.project, [...(groups.get(task.project) ?? []), task]);
  return [...groups.entries()].sort(([a], [b]) => {
    if (a === null || b === null) return a === null ? 1 : -1;
    return a.localeCompare(b, undefined, { sensitivity: 'base' });
  });
}

function byColumnThenDate(a: Task, b: Task): number {
  return (
    COLUMNS.indexOf(a.status) - COLUMNS.indexOf(b.status) ||
    enteredColumnOn(a).localeCompare(enteredColumnOn(b)) ||
    a.title.localeCompare(b.title)
  );
}

function introduction(count: number, columns: readonly Status[]): string {
  const tasks = count === 1 ? 'The 1 task' : `The ${count} tasks`;
  return `${tasks} in ${describeColumns(columns)} on my mboard board follow, grouped by project. Each file path is relative to the current folder, which is the board folder.`;
}

function tagLegend(prompt: string, today: LocalDate): string[] {
  const tags = promptTagsIn(prompt);
  if (tags.length === 0) return [];
  return [
    [
      'Some words in the prompt are tags. Each one means:',
      ...tags.map((tag) => `- ${promptTagMeaning(tag, today)}`),
    ].join('\n'),
  ];
}

/**
 * The prompt **Open agent** starts the agent with: the saved prompt the person chose, with each of its tags as its
 * word, and what those tags mean (ADR 0021). Then the tasks from the agent's columns, grouped by project (No
 * project last) and ordered by column, then by the date each entered its column. Each task lists its column, the
 * date it entered it (for a task in Done, the date it was completed), its age, its dates, its file and, quoted, its
 * description and comments.
 */
export function composeAgentPrompt(
  prompt: string,
  tasks: readonly Task[],
  columns: readonly Status[],
  context: AgentPromptContext,
): string {
  const projects = byProject(tasks).map(([project, projectTasks]) =>
    [
      `## ${project ?? NO_PROJECT_HEADING}`,
      ...[...projectTasks].sort(byColumnThenDate).map((task) => taskBlock(task, context)),
    ].join('\n\n'),
  );
  const ownPrompt = expandPromptTags(prompt).trim();
  const opening = ownPrompt === '' ? [] : [ownPrompt, '---', ...tagLegend(prompt, context.today)];
  return [...opening, introduction(tasks.length, columns), ...projects].join('\n\n') + '\n';
}
