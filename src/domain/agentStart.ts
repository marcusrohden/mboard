/**
 * Starting a new agent from mboard (ADR 0029, ADR 0030): the pure rules for naming it in Herdr, showing the Claude
 * config folders it can run under, the folder and config it starts with, and the first message it is offered.
 */
import { MAX_CHAT_MESSAGE_LENGTH, withoutControlCharacters } from './agentChat';
import type { Task } from './model';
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
}

/**
 * Where to start an agent, under which Claude config folder, the first message to send it, and the title of the task
 * it starts for, which names its Herdr workspace, or `null` for one started on its own.
 */
export interface AgentStartRequest {
  folder: string;
  configDir: string;
  message: string;
  taskTitle: string | null;
}

/**
 * What a profile keeps about starting agents (ADR 0030): the folder new agents start in, such as the person's
 * projects folder, chosen in Settings, and the Claude config folder the last agent started under. Only main writes
 * them, so the renderer can't name a folder of its own.
 */
export interface AgentStartSettings {
  folder: string | null;
  configDir: string | null;
}

export const DEFAULT_AGENT_START_SETTINGS: Readonly<AgentStartSettings> = Object.freeze({
  folder: null,
  configDir: null,
});

function readAbsolutePath(value: unknown): string | null {
  return typeof value === 'string' && value.startsWith('/') && !/[\0\r\n]/.test(value) ? value : null;
}

/** Reads saved agent start settings. Each one that is missing or isn't an absolute path reads as none. */
export function sanitiseAgentStartSettings(raw: unknown): AgentStartSettings {
  const source = isRecord(raw) ? raw : {};
  return { folder: readAbsolutePath(source['folder']), configDir: readAbsolutePath(source['configDir']) };
}

/**
 * The first message a new agent is offered, which the person can change: to ask which project to work on, find it
 * (in `folder`, the default folder, when there is one) and work from that project's root folder.
 */
export function firstAgentMessage(folder: string | null): string {
  const where = folder === null ? '' : ` in ${folder}`;
  return `Ask me which project folder to work on. Then find that folder${where} and cd into the project's root folder before doing anything else.`;
}

/**
 * The first message a new agent for `task` is offered: the project question, then the task's title, project and
 * description, without control characters and cut to fit the chat's length limit, so it can be sent as it is.
 */
export function taskAgentMessage(task: Pick<Task, 'title' | 'project' | 'description'>, folder: string | null): string {
  const lines = [`Then work on this task from my board.`, '', `Task: ${task.title}`];
  if (task.project !== null) lines.push(`Project: ${task.project}`);
  if (task.description.trim() !== '') lines.push('', task.description.trim());
  const message = withoutControlCharacters(`${firstAgentMessage(folder)}\n\n${lines.join('\n')}`);
  return message.length > MAX_CHAT_MESSAGE_LENGTH ? `${message.slice(0, MAX_CHAT_MESSAGE_LENGTH - 1)}…` : message;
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
