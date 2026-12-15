/**
 * Starting a new agent from mboard (ADR 0029, ADR 0030): the pure rules for naming it in Herdr, showing the Claude
 * config folders it can run under, the folder and config it starts with, the first message it is offered, the system
 * prompt it starts with, and which workspace a running agent belongs to.
 */
import { MAX_CHAT_MESSAGE_LENGTH, withoutControlCharacters } from './agentChat';
import type { Task } from './model';
import { canonicalProject } from './projects';
import { isRecord } from './records';

/** The longest name Herdr takes for an agent, and the pattern it must match. */
const HERDR_NAME_MAX_LENGTH = 32;
const HERDR_NAME = /^[a-z][a-z0-9_-]{0,31}$/;
const SUFFIX_LENGTH = 4;

/** The longest label mboard gives a new agent's Herdr workspace, in characters. */
export const AGENT_WORKSPACE_LABEL_MAX_LENGTH = 40;

/**
 * A Herdr name for a new agent in `folderName`: the folder's name in lower case, letters, digits and dashes only,
 * starting with a letter, followed by `-` and `suffix`, cut to fit Herdr's 32 characters. Falls back to `agent` for a
 * folder whose name has no letters or digits.
 */
export function herdrAgentName(folderName: string, suffix: string): string {
  const slug = folderName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^[^a-z]+/, '')
    .replace(/-+$/, '');
  const base = slug === '' ? 'agent' : slug;
  const tail = `-${suffix
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, SUFFIX_LENGTH)}`;
  const name = `${base.slice(0, HERDR_NAME_MAX_LENGTH - tail.length).replace(/-+$/, '')}${tail}`;
  return HERDR_NAME.test(name) ? name : `agent${tail}`;
}

/**
 * The label of a new agent's Herdr workspace, from its task's title or its folder's name: without control characters
 * or leading dashes, so it can't read as an option, cut to fit; `agent` when nothing is left.
 */
export function agentWorkspaceLabel(name: string): string {
  const cleaned = [...name]
    .filter((character) => character.charCodeAt(0) >= 0x20 && character.charCodeAt(0) !== 0x7f)
    .join('')
    .replace(/^[\s-]+/, '')
    .trim();
  if (cleaned === '') return 'agent';
  return cleaned.length > AGENT_WORKSPACE_LABEL_MAX_LENGTH
    ? `${cleaned.slice(0, AGENT_WORKSPACE_LABEL_MAX_LENGTH - 1)}…`
    : cleaned;
}

/** A Claude config folder as the person knows it: under their home as `~/…`, else as it is. */
export function configDirLabel(configDir: string, home: string): string {
  const prefix = home.endsWith('/') ? home : `${home}/`;
  return configDir.startsWith(prefix) ? `~/${configDir.slice(prefix.length)}` : configDir;
}

/** A Claude config folder a new agent can run under. */
export interface AgentConfigChoice {
  path: string;
  label: string;
}

/**
 * What starting an agent can be told to use: the Claude config folders there are, the active profile's default
 * folder for new agents, and the config folder its last agent started under while that is still one of them.
 */
export interface AgentStartChoices {
  configDirs: AgentConfigChoice[];
  folder: string | null;
  configDir: string | null;
  /** The workspaces agents start in: the person's, or those mboard suggests before they have any (ADR 0051). */
  workspaces: AgentWorkspace[];
  /** Each project's home, by the project's name. */
  projects: Record<string, ProjectHome>;
  /**
   * The profile's default workspace (ADR 0057): that of every project without one of its own, and the one agents
   * without a project, and Open agent's (ADR 0058), run under. `null` for none.
   */
  defaultWorkspaceId: string | null;
}

/**
 * Where to start an agent, under which Claude config folder, the first message to send it, and the title of the task
 * it starts for, which names its Herdr workspace, or `null` for one started on its own.
 */
export interface AgentStartRequest {
  folder: string;
  /** The Claude config folder to run under, unless the agent's project has a workspace, whose config wins. */
  configDir: string;
  message: string;
  taskTitle: string | null;
  /**
   * The project the agent works on, whose kept folder it starts in, or `null` for one in the default folder or one
   * picked (ADR 0052).
   */
  project: string | null;
}

/**
 * A workspace agents start in (ADR 0051): a name the person knows it by, such as Personal or April9, and the Claude
 * config folder its agents run under.
 */
export interface AgentWorkspace {
  id: string;
  name: string;
  configDir: string;
}

/** Where a project's agents start (ADR 0051): its folder, and the workspace whose Claude config they run under. */
export interface ProjectHome {
  folder: string | null;
  workspaceId: string | null;
}

/** Whether `home` keeps nothing, so it needn't be kept at all. */
export function isEmptyProjectHome(home: ProjectHome): boolean {
  return home.folder === null && home.workspaceId === null;
}

/** The longest system prompt mboard keeps for its agents, in characters (ADR 0057). */
export const MAX_SYSTEM_PROMPT_LENGTH = MAX_CHAT_MESSAGE_LENGTH;

/**
 * The system prompt every agent mboard starts is given, as kept (ADR 0057): without control characters but newlines
 * and tabs, cut to `MAX_SYSTEM_PROMPT_LENGTH`; `null` for anything else, or one that is blank.
 */
export function agentSystemPrompt(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const prompt = withoutControlCharacters(raw).slice(0, MAX_SYSTEM_PROMPT_LENGTH);
  return prompt.trim() === '' ? null : prompt;
}

/** The longest hint of a system prompt an agent's details show, in characters. */
export const SYSTEM_PROMPT_HINT_LENGTH = 160;

/** The start of `prompt` on one line, its spaces and line breaks run together, cut to fit an agent's details. */
export function systemPromptHint(prompt: string): string | null {
  const line = prompt.replace(/\s+/g, ' ').trim();
  if (line === '') return null;
  return line.length > SYSTEM_PROMPT_HINT_LENGTH ? `${line.slice(0, SYSTEM_PROMPT_HINT_LENGTH - 1).trimEnd()}…` : line;
}

/**
 * What a profile keeps about starting agents (ADR 0030, ADR 0051): the folder new agents start in, such as the
 * person's projects folder, chosen in Settings; the Claude config folder the last agent started under; the workspaces
 * agents start in, or `null` before the person has any, when mboard offers one for each Claude config folder; and
 * each project's home, by the project's name. Only main writes them, so the renderer can't name a folder of its own.
 */
export interface AgentStartSettings {
  folder: string | null;
  configDir: string | null;
  workspaces: AgentWorkspace[] | null;
  projects: Record<string, ProjectHome>;
  /**
   * The workspace of every project without one of its own, and the one agents without a project and Open agent's run
   * under (ADR 0057, ADR 0058), or `null` for none.
   */
  defaultWorkspaceId: string | null;
}

export const DEFAULT_AGENT_START_SETTINGS: Readonly<AgentStartSettings> = Object.freeze({
  folder: null,
  configDir: null,
  workspaces: null,
  projects: {},
  defaultWorkspaceId: null,
});

/** A workspace as the person edits it in Settings: its id, or `null` for a new one, its name and its config folder. */
export interface AgentWorkspaceDraft {
  id: string | null;
  name: string;
  configDir: string;
}

/** The longest name a workspace can have, in characters. */
export const MAX_WORKSPACE_NAME_LENGTH = 40;
/** The most workspaces a profile keeps. */
export const MAX_WORKSPACES = 12;
const WORKSPACE_ID = /^[a-z0-9-]{1,40}$/;

/** Whether `value` can be a workspace's id: lower-case letters, digits and dashes, up to 40. */
export function isWorkspaceId(value: unknown): value is string {
  return typeof value === 'string' && WORKSPACE_ID.test(value);
}

function readAbsolutePath(value: unknown): string | null {
  return typeof value === 'string' && value.startsWith('/') && !/[\0\r\n]/.test(value) ? value : null;
}

/** A workspace's name as kept: trimmed, one line, cut to fit; `null` when nothing is left. */
export function workspaceName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const name = withoutControlCharacters(raw).replace(/\s+/g, ' ').trim();
  return name === '' ? null : name.slice(0, MAX_WORKSPACE_NAME_LENGTH);
}

function readWorkspaces(raw: unknown): AgentWorkspace[] | null {
  if (!Array.isArray(raw)) return null;
  const seenIds = new Set<string>();
  const seenNames = new Set<string>();
  return raw
    .flatMap((entry): AgentWorkspace[] => {
      if (!isRecord(entry)) return [];
      const id = isWorkspaceId(entry['id']) ? entry['id'] : null;
      const name = workspaceName(entry['name']);
      const configDir = readAbsolutePath(entry['configDir']);
      if (id === null || name === null || configDir === null) return [];
      if (seenIds.has(id) || seenNames.has(name.toLowerCase())) return [];
      seenIds.add(id);
      seenNames.add(name.toLowerCase());
      return [{ id, name, configDir }];
    })
    .slice(0, MAX_WORKSPACES);
}

/**
 * Whether `name` can name a project's home: not blank, without spaces at either end, on one line, without control
 * characters, and not one of an object's own built-in keys.
 */
export function isProjectHomeName(name: string): boolean {
  return (
    name !== '' &&
    name === name.trim() &&
    !/[\n\t]/.test(name) &&
    withoutControlCharacters(name) === name &&
    name !== '__proto__'
  );
}

function readProjects(raw: unknown, workspaces: readonly AgentWorkspace[] | null): Record<string, ProjectHome> {
  if (!isRecord(raw)) return {};
  const ids = new Set((workspaces ?? []).map((workspace) => workspace.id));
  const seen = new Set<string>();
  const entries = Object.entries(raw).flatMap(([project, home]): [string, ProjectHome][] => {
    if (!isRecord(home) || !isProjectHomeName(project) || seen.has(project.toLowerCase())) return [];
    const folder = readAbsolutePath(home['folder']);
    const workspaceId =
      typeof home['workspaceId'] === 'string' && ids.has(home['workspaceId']) ? home['workspaceId'] : null;
    const kept = { folder, workspaceId };
    if (isEmptyProjectHome(kept)) return [];
    seen.add(project.toLowerCase());
    return [[project, kept]];
  });
  return Object.fromEntries(entries);
}

/**
 * Reads saved agent start settings. Each one that is missing or isn't valid reads as none: a path that isn't
 * absolute, a workspace without an id, name or absolute config folder, or a project home or the default workspace
 * naming a workspace there isn't. The first messages an earlier mboard kept with project homes are dropped (ADR 0057).
 */
export function sanitiseAgentStartSettings(raw: unknown): AgentStartSettings {
  const source = isRecord(raw) ? raw : {};
  const workspaces = readWorkspaces(source['workspaces']);
  const defaultWorkspaceId = source['defaultWorkspaceId'];
  return {
    folder: readAbsolutePath(source['folder']),
    configDir: readAbsolutePath(source['configDir']),
    workspaces,
    projects: readProjects(source['projects'], workspaces),
    defaultWorkspaceId:
      typeof defaultWorkspaceId === 'string' && (workspaces ?? []).some((each) => each.id === defaultWorkspaceId)
        ? defaultWorkspaceId
        : null,
  };
}

/** The home kept for `project`, matched without regard to case, or `null` when none is kept. */
export function projectHomeOf(projects: Readonly<Record<string, ProjectHome>>, project: string): ProjectHome | null {
  const key = Object.keys(projects).find((known) => known.toLowerCase() === project.toLowerCase());
  return key === undefined || !Object.hasOwn(projects, key) ? null : (projects[key] ?? null);
}

/**
 * The workspaces mboard offers before the person has any: one for each Claude config folder there is, named from the
 * folder, such as Personal for `~/.claude-personal`, or Default for `~/.claude`, numbered where two would share a
 * name, with an id from the name, so a folder read later doesn't move another's id.
 */
export function suggestedWorkspaces(configDirs: readonly string[]): AgentWorkspace[] {
  const taken = new Set<string>();
  return configDirs.slice(0, MAX_WORKSPACES).map((configDir) => {
    const base = configDir.split('/').at(-1) ?? '';
    const suffix = base.replace(/^\.?claude-?/, '');
    const plain = suffix === '' ? 'Default' : suffix.charAt(0).toUpperCase() + suffix.slice(1);
    let name = plain.slice(0, MAX_WORKSPACE_NAME_LENGTH);
    for (let count = 2; taken.has(name.toLowerCase()); count += 1) name = `${plain.slice(0, 34)} ${count}`;
    taken.add(name.toLowerCase());
    const slug =
      name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'default';
    return { id: `workspace-${slug}`.slice(0, 40), name, configDir };
  });
}

/**
 * The id of the workspace `project`'s agents start in (ADR 0057): its own, else the profile's default one, else `null`.
 * A project without a home of its own takes the default too.
 */
export function projectWorkspaceId(
  homes: Readonly<Record<string, ProjectHome>>,
  project: string,
  defaultWorkspaceId: string | null,
): string | null {
  return projectHomeOf(homes, project)?.workspaceId ?? defaultWorkspaceId;
}

/** Projects whose agents start in one workspace, or in none for `workspace: null`. */
export interface ProjectGroup {
  workspace: AgentWorkspace | null;
  projects: string[];
}

/**
 * `projects` grouped by the workspace their agents start in, for choosing one (ADR 0055): a group for each workspace
 * with projects, in the workspaces' order, then one for the projects without a workspace, or with one there isn't. A
 * project without a workspace of its own is in the profile's default one (ADR 0057). Each group's projects are sorted
 * by name; empty groups are left out.
 */
export function projectsByWorkspace(
  projects: readonly string[],
  homes: Readonly<Record<string, ProjectHome>>,
  workspaces: readonly AgentWorkspace[],
  defaultWorkspaceId: string | null = null,
): ProjectGroup[] {
  const sorted = [...projects].sort((a, b) => a.localeCompare(b));
  const workspaceOf = (project: string): string | null => projectWorkspaceId(homes, project, defaultWorkspaceId);
  const known = new Set(workspaces.map((workspace) => workspace.id));
  const grouped: ProjectGroup[] = workspaces.map((workspace) => ({
    workspace,
    projects: sorted.filter((project) => workspaceOf(project) === workspace.id),
  }));
  grouped.push({
    workspace: null,
    projects: sorted.filter((project) => {
      const id = workspaceOf(project);
      return id === null || !known.has(id);
    }),
  });
  return grouped.filter((group) => group.projects.length > 0);
}

/**
 * The first message a new agent is offered, which the person can change: nothing for an agent on its own (ADR 0057);
 * for an agent on `task`, the task's title, project and description. Without control characters and cut to fit the
 * chat's length limit, so it can be sent as it is.
 */
export function offeredAgentMessage(task: Pick<Task, 'title' | 'project' | 'description'> | null): string {
  if (task === null) return '';
  const lines = ['Work on this task from my board.', '', `Task: ${task.title}`];
  if (task.project !== null) lines.push(`Project: ${task.project}`);
  if (task.description.trim() !== '') lines.push('', task.description.trim());
  const message = withoutControlCharacters(lines.join('\n'));
  return message.length > MAX_CHAT_MESSAGE_LENGTH ? `${message.slice(0, MAX_CHAT_MESSAGE_LENGTH - 1)}…` : message;
}

/**
 * How to start an agent on `task` straight away, without the New agent dialog (ADR 0057): in its project's kept folder,
 * under its project's workspace, or the profile's default one, with the task as its first message. `null` when that
 * place isn't known yet, as for a task without a project, a project without a folder or a workspace, or a workspace
 * whose Claude config folder mboard no longer reads, so the dialog can ask.
 */
export function directAgentStart(
  task: Pick<Task, 'title' | 'project' | 'description'>,
  boardProjects: readonly string[],
  choices: Pick<AgentStartChoices, 'projects' | 'workspaces' | 'defaultWorkspaceId' | 'configDirs'>,
): AgentStartRequest | null {
  const project = canonicalProject(task.project, boardProjects);
  if (project === null) return null;
  const folder = projectHomeOf(choices.projects, project)?.folder ?? null;
  const workspaceId = projectWorkspaceId(choices.projects, project, choices.defaultWorkspaceId);
  const workspace = choices.workspaces.find((each) => each.id === workspaceId);
  if (folder === null || workspace === undefined) return null;
  if (!choices.configDirs.some((dir) => dir.path === workspace.configDir)) return null;
  return { folder, configDir: workspace.configDir, message: offeredAgentMessage(task), taskTitle: task.title, project };
}

/** Whether `folder` is `parent` or inside it. */
function isWithin(folder: string, parent: string): boolean {
  const base = parent.endsWith('/') ? parent.slice(0, -1) : parent;
  return folder === base || folder.startsWith(`${base}/`);
}

/** What `workspaceOfAgent` reads of a running agent: the folders it works in and the config folder it runs under. */
export interface AgentPlace {
  projectFolder: string | null;
  cwd: string | null;
  configDir: string;
}

/**
 * The workspace a running agent belongs to (ADR 0057): that of the project whose kept folder holds the folder it works
 * in, the deepest such folder first, which is the profile's default one for a project without its own; else the
 * default workspace when the agent runs under its config folder; else the one workspace whose config folder it runs
 * under. `null` when none tells, as for two workspaces sharing its config folder, neither of them the default.
 */
export function workspaceOfAgent(
  agent: AgentPlace,
  homes: Readonly<Record<string, ProjectHome>>,
  workspaces: readonly AgentWorkspace[],
  defaultWorkspaceId: string | null = null,
): AgentWorkspace | null {
  const byId = new Map(workspaces.map((workspace) => [workspace.id, workspace]));
  const folders = [agent.projectFolder, agent.cwd].filter((folder): folder is string => folder !== null);
  const homesWithFolder = Object.values(homes)
    .filter((home): home is ProjectHome & { folder: string } => home.folder !== null)
    .sort((a, b) => b.folder.length - a.folder.length);
  for (const folder of folders) {
    const home = homesWithFolder.find((candidate) => isWithin(folder, candidate.folder));
    const workspace = byId.get(home?.workspaceId ?? defaultWorkspaceId ?? '');
    if (home !== undefined && workspace !== undefined && workspace.configDir === agent.configDir) return workspace;
  }
  const sharingConfig = workspaces.filter((workspace) => workspace.configDir === agent.configDir);
  const fallback = sharingConfig.find((workspace) => workspace.id === defaultWorkspaceId);
  if (fallback !== undefined) return fallback;
  return sharingConfig.length === 1 ? (sharingConfig[0] ?? null) : null;
}

/**
 * How starting an agent went:
 * - `started`: it took the message, and the Agents view knows its session by `key`.
 * - `sent`: it took the message but Herdr hasn't named its session yet, so the chat can't open on it now.
 * - `unsent`: Claude runs, but Herdr didn't take the message. mboard shows that tab for the person to type it there.
 * - `waiting`: Claude asked something in Herdr before it could start. mboard shows that tab, sends the message once
 *   Claude is ready, and says how that went.
 */
export type AgentStartResult =
  | { kind: 'started'; key: string }
  | { kind: 'sent' }
  | { kind: 'unsent' }
  | { kind: 'waiting' };

/** Whether an agent can be started for `task`: one still being worked on, live and not complete. */
export function canStartAgentFor(task: Pick<Task, 'status' | 'isArchived'>): boolean {
  return !task.isArchived && task.status !== 'Done';
}
