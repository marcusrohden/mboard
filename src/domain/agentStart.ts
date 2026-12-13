/**
 * Starting a new agent from the Agents view (ADR 0029): the pure rules for naming it in Herdr and showing the Claude
 * config folders it can run under.
 */

/** The longest name Herdr takes for an agent, and the pattern it must match. */
const HERDR_NAME_MAX_LENGTH = 32;
const HERDR_NAME = /^[a-z][a-z0-9_-]{0,31}$/;
const SUFFIX_LENGTH = 4;

/** The longest label mboard gives a new Herdr tab, in characters. */
export const AGENT_TAB_LABEL_MAX_LENGTH = 40;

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
 * The label of a new agent's Herdr tab: its folder's name without control characters or leading dashes, so it can't
 * read as an option, cut to fit; `agent` when nothing is left.
 */
export function agentTabLabel(folderName: string): string {
  const cleaned = [...folderName]
    .filter((character) => character.charCodeAt(0) >= 0x20 && character.charCodeAt(0) !== 0x7f)
    .join('')
    .replace(/^[\s-]+/, '')
    .trim();
  if (cleaned === '') return 'agent';
  return cleaned.length > AGENT_TAB_LABEL_MAX_LENGTH ? `${cleaned.slice(0, AGENT_TAB_LABEL_MAX_LENGTH - 1)}…` : cleaned;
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

/** What starting an agent can be told to use: the Claude config folders there are. */
export interface AgentStartChoices {
  configDirs: AgentConfigChoice[];
}

/** Where to start an agent, under which Claude config folder, and the first message to send it. */
export interface AgentStartRequest {
  folder: string;
  configDir: string;
  message: string;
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
