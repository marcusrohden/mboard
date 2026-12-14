/**
 * The skills and commands a session can run by typing `/name` in the chat, as Claude Code finds them in its config
 * folder, its project and its plugins (ADR 0038), and how the chat's picker matches what was typed. These are the pure
 * rules.
 */
import { readFrontmatterMap, splitFrontmatter } from './frontmatter';

/** Where a slash command comes from: a skill folder or a command file. */
export type SlashCommandKind = 'skill' | 'command';

/** One thing the person can run by typing `/name` in the chat. */
export interface SlashCommand {
  /** What follows the slash, such as `tdd` or `mattpocock-skills:grilling`. */
  name: string;
  kind: SlashCommandKind;
  description: string | null;
  /** What the command takes after its name, such as `<PR number>`, when it says. */
  argumentHint: string | null;
}

/** The most commands one session lists, so a vast plugin folder can't flood the picker. */
export const MAX_SLASH_COMMANDS = 500;
/** The most the picker shows at once. */
export const MAX_SLASH_MATCHES = 50;
/** The longest description kept, in characters. */
const MAX_DESCRIPTION_LENGTH = 300;
/** A name Claude Code would accept after a slash: letters, digits, and `-`, `_`, `.` and `:` between them. */
const COMMAND_NAME = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;

function textValue(fields: Map<unknown, unknown>, key: string): string | null {
  const value = fields.get(key);
  if (typeof value !== 'string') return null;
  const trimmed = value.replace(/\s+/g, ' ').trim();
  return trimmed === '' ? null : trimmed;
}

function shortened(text: string | null): string | null {
  if (text === null || text.length <= MAX_DESCRIPTION_LENGTH) return text;
  return `${text.slice(0, MAX_DESCRIPTION_LENGTH - 1).trimEnd()}…`;
}

/** The first line of prose in a markdown body, for a command that has no description of its own. */
function firstLineOf(body: string): string | null {
  const line = body
    .split('\n')
    .map((candidate) => candidate.replace(/^#+\s*/, '').trim())
    .find((candidate) => candidate !== '');
  return line ?? null;
}

/**
 * The slash command a skill's `SKILL.md` or a command's markdown file offers, or `null` when it offers none: its
 * name isn't one Claude Code takes, or it says it isn't for the person to run (`user-invocable: false`). A skill is
 * named by its frontmatter's `name`, else its folder; a command by its file. `namespace`, such as a plugin's name,
 * goes before it as `namespace:name`.
 */
export function slashCommandOf(
  kind: SlashCommandKind,
  fallbackName: string,
  content: string,
  namespace: string | null = null,
): SlashCommand | null {
  const { frontmatter, body } = splitFrontmatter(content);
  const read = frontmatter === null ? new Map<unknown, unknown>() : readFrontmatterMap(frontmatter);
  const fields = typeof read === 'string' ? new Map<unknown, unknown>() : read;
  if (fields.get('user-invocable') === false) return null;
  const ownName = kind === 'skill' ? (textValue(fields, 'name') ?? fallbackName) : fallbackName;
  const name = namespace === null ? ownName : `${namespace}:${ownName}`;
  if (!COMMAND_NAME.test(name)) return null;
  return {
    name,
    kind,
    description: shortened(textValue(fields, 'description') ?? firstLineOf(body)),
    argumentHint: shortened(textValue(fields, 'argument-hint')),
  };
}

/**
 * The commands to list: one per name, the first found winning, as a project's own over the person's, sorted by name
 * and at most `MAX_SLASH_COMMANDS`.
 */
export function uniqueSlashCommands(found: readonly SlashCommand[]): SlashCommand[] {
  const byName = new Map<string, SlashCommand>();
  for (const command of found) if (!byName.has(command.name)) byName.set(command.name, command);
  return [...byName.values()].sort((one, other) => one.name.localeCompare(other.name)).slice(0, MAX_SLASH_COMMANDS);
}

/**
 * What the person is typing as a command's name: the text after a leading slash, while the message is that word
 * alone, or `null` once it holds anything else, such as a space before the command's arguments.
 */
export function slashQueryOf(draft: string): string | null {
  const match = /^\/([^\s/]*)$/.exec(draft);
  return match === null ? null : (match[1] ?? '');
}

/**
 * The commands that match `query`, best first: those whose name starts with it, then those whose name contains it,
 * case ignored, each in the order given. All of them for an empty query. At most `MAX_SLASH_MATCHES`.
 */
export function matchSlashCommands(commands: readonly SlashCommand[], query: string): SlashCommand[] {
  const wanted = query.toLowerCase();
  const starting = commands.filter((command) => command.name.toLowerCase().startsWith(wanted));
  const containing = commands.filter(
    (command) => !command.name.toLowerCase().startsWith(wanted) && command.name.toLowerCase().includes(wanted),
  );
  return [...starting, ...containing].slice(0, MAX_SLASH_MATCHES);
}
