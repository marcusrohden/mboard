/**
 * Starting a new agent from mboard (ADR 0029, ADR 0030): the pure rules for naming it in Herdr, showing the Claude
 * config folders it can run under, the folder and config it starts with, the first message it is offered, the system
 * prompt it starts with, and which profile a running agent belongs to (ADR 0061).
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
 * A profile as the Agents view tags its agents with (ADR 0061) and New agent starts them for (ADR 0062): its id, its
 * name, the Claude config folder its agents run under, or `null` before one is chosen, and its project homes, by the
 * project's name.
 */
export interface AgentProfile {
  id: string;
  name: string;
  claudeConfigDir: string | null;
  projects: Record<string, ProjectHome>;
}

/**
 * What starting an agent can be told to use: the Claude config folders there are, the active profile's default folder
 * for new agents, the Claude config folder its agents run under (ADR 0061), its project homes, and every profile, so a
 * running agent can be tagged with the one it belongs to.
 */
export interface AgentStartChoices {
  configDirs: AgentConfigChoice[];
  folder: string | null;
  /** The active profile's Claude config folder, as kept, even one mboard no longer reads; `null` before one is chosen. */
  claudeConfigDir: string | null;
  /** Each project's home, by the project's name. */
  projects: Record<string, ProjectHome>;
  profiles: AgentProfile[];
  activeProfileId: string;
}

/**
 * Where to start an agent, the first message to send it, and the title of the task it starts for, which names its
 * Herdr workspace, or `null` for one started on its own. It runs under the Claude config folder of the profile it
 * starts for, which main reads itself (ADR 0061, ADR 0062).
 */
export interface AgentStartRequest {
  folder: string;
  message: string;
  taskTitle: string | null;
  /**
   * The project the agent works on, whose kept folder it starts in, or `null` for one in the default folder or one
   * picked (ADR 0052).
   */
  project: string | null;
  /**
   * The profile whose project it is, whose Claude config the agent runs under (ADR 0062), or `null` for the active
   * profile. An agent on no project always starts for the active profile.
   */
  profileId: string | null;
}

/** The projects on a profile's board, with those it keeps a home for, as New agent lists them (ADR 0062). */
export interface ProfileProjects {
  profileId: string;
  projects: string[];
}

/** One profile's projects in New agent's Project list (ADR 0062), sorted by name, under the profile's name. */
export interface AgentProjectGroup {
  profileId: string;
  name: string;
  projects: string[];
}

/**
 * The project names of a profile for New agent (ADR 0062): those on its board, then those it keeps a home for that
 * its board doesn't name, matched without regard to case, so a home whose tasks were all deleted can still be chosen.
 */
export function profileProjectNames(
  boardProjects: readonly string[],
  homes: Readonly<Record<string, ProjectHome>>,
): string[] {
  const seen = new Set(boardProjects.map((project) => project.toLowerCase()));
  const kept = Object.keys(homes).filter((project) => !seen.has(project.toLowerCase()));
  return [...boardProjects, ...kept];
}

/**
 * New agent's Project list (ADR 0062): a group for each profile with projects, in the profiles' order, each sorted by
 * name. The active profile's are `activeProjects`, the open board's, with the projects it keeps a home for, first
 * when the profiles don't list it; every other profile's are those `others` names for it.
 */
export function agentProjectGroups(
  activeProjects: readonly string[],
  choices: Pick<AgentStartChoices, 'profiles' | 'activeProfileId' | 'projects'>,
  others: readonly ProfileProjects[],
): AgentProjectGroup[] {
  const { activeProfileId } = choices;
  const isActiveListed = choices.profiles.some((profile) => profile.id === activeProfileId);
  const profiles = isActiveListed ? choices.profiles : [{ id: activeProfileId, name: '' }, ...choices.profiles];
  return profiles
    .map(({ id, name }) => {
      const projects =
        id === activeProfileId
          ? profileProjectNames(activeProjects, choices.projects)
          : (others.find((each) => each.profileId === id)?.projects ?? []);
      return { profileId: id, name, projects: [...projects].sort((a, b) => a.localeCompare(b)) };
    })
    .filter((group) => group.projects.length > 0);
}

/** Where a project's agents start (ADR 0051): its folder. They run under the profile's Claude config (ADR 0061). */
export interface ProjectHome {
  folder: string;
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
 * What a profile keeps about starting agents (ADR 0030, ADR 0051, ADR 0061): the folder new agents without a project
 * start in, such as the person's projects folder, chosen in Settings; the Claude config folder every agent of the
 * profile runs under, or `null` before one is chosen; and each project's folder, by the project's name. Only main
 * writes them, so the renderer can't name a folder of its own.
 */
export interface AgentStartSettings {
  folder: string | null;
  claudeConfigDir: string | null;
  projects: Record<string, ProjectHome>;
}

/**
 * A change to a profile's agent start settings, worked out from the settings as they are when it is applied, so a
 * read and its write can't be split by another change: the settings to change, or `null` to change nothing.
 */
export type AgentStartChange = (current: AgentStartSettings) => Partial<AgentStartSettings> | null;

export const DEFAULT_AGENT_START_SETTINGS: Readonly<AgentStartSettings> = Object.freeze({
  folder: null,
  claudeConfigDir: null,
  projects: {},
});

function readAbsolutePath(value: unknown): string | null {
  return typeof value === 'string' && value.startsWith('/') && !/[\0\r\n]/.test(value) ? value : null;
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

function readProjects(raw: unknown): Record<string, ProjectHome> {
  if (!isRecord(raw)) return {};
  const seen = new Set<string>();
  const entries = Object.entries(raw).flatMap(([project, home]): [string, ProjectHome][] => {
    if (!isRecord(home) || !isProjectHomeName(project) || seen.has(project.toLowerCase())) return [];
    const folder = readAbsolutePath(home['folder']);
    if (folder === null) return [];
    seen.add(project.toLowerCase());
    return [[project, { folder }]];
  });
  return Object.fromEntries(entries);
}

/**
 * The Claude config folder a profile kept by an earlier mboard runs under (ADR 0061): that of its workspace named like
 * the profile, matched without regard to case; else that of its default workspace; else the one its last agent used.
 */
function legacyClaudeConfigDir(source: Readonly<Record<string, unknown>>, profileName: string | null): string | null {
  const workspaces = Array.isArray(source['workspaces']) ? source['workspaces'].filter(isRecord) : [];
  const configOf = (workspace: Readonly<Record<string, unknown>> | undefined): string | null =>
    workspace === undefined ? null : readAbsolutePath(workspace['configDir']);
  const named =
    profileName === null
      ? undefined
      : workspaces.find(
          (workspace) =>
            typeof workspace['name'] === 'string' &&
            workspace['name'].trim().toLowerCase() === profileName.trim().toLowerCase(),
        );
  const byDefault = workspaces.find(
    (workspace) => typeof source['defaultWorkspaceId'] === 'string' && workspace['id'] === source['defaultWorkspaceId'],
  );
  return configOf(named) ?? configOf(byDefault) ?? readAbsolutePath(source['configDir']);
}

/**
 * Reads saved agent start settings. Each one that is missing or isn't valid reads as none: a path that isn't
 * absolute, or a project home without a folder. Settings an earlier mboard kept, without `claudeConfigDir`, take the
 * Claude config folder of their workspaces as `legacyClaudeConfigDir` finds it, given the profile's name; their
 * workspaces, default workspace, last config folder and project first messages are dropped (ADR 0057, ADR 0061).
 */
export function sanitiseAgentStartSettings(raw: unknown, profileName: string | null = null): AgentStartSettings {
  const source = isRecord(raw) ? raw : {};
  return {
    folder: readAbsolutePath(source['folder']),
    claudeConfigDir: Object.hasOwn(source, 'claudeConfigDir')
      ? readAbsolutePath(source['claudeConfigDir'])
      : legacyClaudeConfigDir(source, profileName),
    projects: readProjects(source['projects']),
  };
}

/** The home kept for `project`, matched without regard to case, or `null` when none is kept. */
export function projectHomeOf(projects: Readonly<Record<string, ProjectHome>>, project: string): ProjectHome | null {
  const key = Object.keys(projects).find((known) => known.toLowerCase() === project.toLowerCase());
  return key === undefined || !Object.hasOwn(projects, key) ? null : (projects[key] ?? null);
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
 * under the profile's Claude config (ADR 0061), with the task as its first message. `null` when that place isn't known
 * yet, as for a task without a project, a project without a folder, or a profile without a Claude config folder that
 * mboard reads, so the dialog can ask.
 */
export function directAgentStart(
  task: Pick<Task, 'title' | 'project' | 'description'>,
  boardProjects: readonly string[],
  choices: Pick<AgentStartChoices, 'projects' | 'claudeConfigDir' | 'configDirs'>,
): AgentStartRequest | null {
  const project = canonicalProject(task.project, boardProjects);
  if (project === null) return null;
  const folder = projectHomeOf(choices.projects, project)?.folder ?? null;
  if (folder === null || !isReadableConfig(choices)) return null;
  return { folder, message: offeredAgentMessage(task), taskTitle: task.title, project, profileId: null };
}

/** `configDir` as the person knows it, from the config folders mboard reads, or as it is when it reads none such. */
export function configDirLabelIn(choices: Pick<AgentStartChoices, 'configDirs'>, configDir: string): string {
  return choices.configDirs.find((dir) => dir.path === configDir)?.label ?? configDir;
}

/** Whether the active profile has a Claude config folder that mboard still reads. */
export function isReadableConfig(choices: Pick<AgentStartChoices, 'claudeConfigDir' | 'configDirs'>): boolean {
  return choices.configDirs.some((dir) => dir.path === choices.claudeConfigDir);
}

/**
 * What the person is told when a profile's agents can't start under its Claude config (ADR 0061): the active
 * profile's, or another's, which Settings can only change once that profile is switched to (ADR 0062).
 */
export const ProfileConfigMessage = {
  none: 'This profile has no Claude config yet. Choose one in Settings › Agent.',
  gone: (label: string) =>
    `mboard doesn't read ${label}, this profile's Claude config, any more. Choose another in Settings › Agent.`,
  otherNone: (profile: string) =>
    `${profile} has no Claude config yet. Switch to ${profile} and choose one in Settings › Agent.`,
  otherGone: (profile: string, label: string) =>
    `mboard doesn't read ${label}, ${profile}'s Claude config, any more. Switch to ${profile} and choose another in Settings › Agent.`,
};

/**
 * What the person is told when a profile's agents can't start under its Claude config: none is chosen, for a
 * `configLabel` of `null`, or mboard no longer reads the one labelled. `otherProfile` names the profile when it isn't
 * the active one (ADR 0062).
 */
export function unusableConfigMessage(configLabel: string | null, otherProfile: string | null): string {
  if (configLabel === null) {
    return otherProfile === null ? ProfileConfigMessage.none : ProfileConfigMessage.otherNone(otherProfile);
  }
  return otherProfile === null
    ? ProfileConfigMessage.gone(configLabel)
    : ProfileConfigMessage.otherGone(otherProfile, configLabel);
}

/**
 * Why a profile's agents can't start under its Claude config, or `null` when they can: none is chosen, or mboard no
 * longer reads the one chosen. `otherProfile` names the profile when it isn't the active one (ADR 0062).
 */
export function profileConfigProblem(
  choices: Pick<AgentStartChoices, 'claudeConfigDir' | 'configDirs'>,
  label: (configDir: string) => string,
  otherProfile: string | null = null,
): string | null {
  if (isReadableConfig(choices)) return null;
  return unusableConfigMessage(choices.claudeConfigDir === null ? null : label(choices.claudeConfigDir), otherProfile);
}

/** Whether `folder` is `parent` or inside it. */
function isWithin(folder: string, parent: string): boolean {
  const base = parent.endsWith('/') ? parent.slice(0, -1) : parent;
  return folder === base || folder.startsWith(`${base}/`);
}

/** What `profileOfAgent` reads of a running agent: the folders it works in and the config folder it runs under. */
export interface AgentPlace {
  projectFolder: string | null;
  cwd: string | null;
  configDir: string;
}

/**
 * The profile a running agent belongs to (ADR 0061): the one whose Claude config folder it runs under. When several
 * share that folder, the one with a project whose kept folder holds the folder the agent works in, the deepest such
 * folder first, and the active profile's when two keep the same folder; else the active profile, if it is one of them; else `null`, as for an agent under a config folder no
 * profile uses.
 */
export function profileOfAgent(
  agent: AgentPlace,
  profiles: readonly AgentProfile[],
  activeProfileId: string,
): AgentProfile | null {
  const sharing = profiles.filter((profile) => profile.claudeConfigDir === agent.configDir);
  if (sharing.length <= 1) return sharing[0] ?? null;
  const homes = sharing
    .flatMap((profile) => Object.values(profile.projects).map(({ folder }) => ({ profile, folder })))
    .sort(
      (a, b) =>
        b.folder.length - a.folder.length ||
        Number(b.profile.id === activeProfileId) - Number(a.profile.id === activeProfileId),
    );
  for (const folder of [agent.projectFolder, agent.cwd]) {
    if (folder === null) continue;
    const home = homes.find((candidate) => isWithin(folder, candidate.folder));
    if (home !== undefined) return home.profile;
  }
  return sharing.find((profile) => profile.id === activeProfileId) ?? null;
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
