import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { slashCommandOf, uniqueSlashCommands, type SlashCommand } from '../../domain';

/** How long a folder's list is reused before it is read again, so new skills show within a minute. */
const CACHE_MS = 30_000;
/** The largest skill or command file read, so a stray huge file costs nothing. */
const MAX_FILE_BYTES = 256 * 1024;
/** How deep command folders are followed: `commands/a/b.md` is `/a:b`. */
const MAX_COMMAND_DEPTH = 3;

/** Where one session's commands come from: its Claude config folder and the folders it works in. */
export interface SlashCommandSources {
  configDir: string;
  /** The project folder first, then where the session started; each one's `.claude` is read. */
  folders: readonly string[];
}

interface CachedList {
  commands: SlashCommand[];
  readAt: number;
}

type Json = Readonly<Record<string, unknown>>;

function isRecord(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function readText(file: string): Promise<string | null> {
  try {
    const content = await readFile(file, 'utf8');
    return content.length > MAX_FILE_BYTES ? null : content;
  } catch {
    return null;
  }
}

async function readJson(file: string): Promise<unknown> {
  const text = await readText(file);
  if (text === null) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

async function entriesOf(folder: string): Promise<{ name: string; isFolder: boolean }[]> {
  try {
    const entries = await readdir(folder, { withFileTypes: true });
    return entries.map((entry) => ({
      name: entry.name,
      isFolder: entry.isDirectory() || entry.isSymbolicLink(),
    }));
  } catch {
    return [];
  }
}

/** The skills in a `skills` folder: each folder in it with a `SKILL.md`. */
async function skillsIn(folder: string, namespace: string | null): Promise<SlashCommand[]> {
  const found = await Promise.all(
    (await entriesOf(folder))
      .filter((entry) => entry.isFolder && !entry.name.startsWith('.'))
      .map(async (entry) => {
        const content = await readText(path.join(folder, entry.name, 'SKILL.md'));
        return content === null ? null : slashCommandOf('skill', entry.name, content, namespace);
      }),
  );
  return found.filter((command): command is SlashCommand => command !== null);
}

/** The commands in a `commands` folder: each markdown file, a file in a subfolder named `folder:file`. */
async function commandsIn(folder: string, namespace: string | null, depth = 0): Promise<SlashCommand[]> {
  const found = await Promise.all(
    (await entriesOf(folder))
      .filter((entry) => !entry.name.startsWith('.'))
      .map(async (entry): Promise<SlashCommand[]> => {
        const file = path.join(folder, entry.name);
        if (entry.name.endsWith('.md')) {
          const content = await readText(file);
          const command =
            content === null ? null : slashCommandOf('command', entry.name.slice(0, -3), content, namespace);
          return command === null ? [] : [command];
        }
        if (!entry.isFolder || depth + 1 >= MAX_COMMAND_DEPTH) return [];
        const inner = namespace === null ? entry.name : `${namespace}:${entry.name}`;
        return commandsIn(file, inner, depth + 1);
      }),
  );
  return found.flat();
}

/** Both kinds in a folder that may hold `skills` and `commands`, such as `.claude` or a plugin's install folder. */
async function bothIn(folder: string, namespace: string | null): Promise<SlashCommand[]> {
  const [skills, commands] = await Promise.all([
    skillsIn(path.join(folder, 'skills'), namespace),
    commandsIn(path.join(folder, 'commands'), namespace),
  ]);
  return [...skills, ...commands];
}

/** Whether `folder` is `parent` or inside it. */
function isWithin(folder: string, parent: string): boolean {
  const base = parent.replace(/\/+$/, '');
  return folder === base || folder.startsWith(`${base}/`);
}

/**
 * The install folders of the plugins the config folder turns on, as `installed_plugins.json` records them: the
 * person's own, and those installed for a project the session works in.
 */
async function enabledPluginFolders(
  configDir: string,
  folders: readonly string[],
): Promise<{ name: string; folder: string }[]> {
  const settings = await readJson(path.join(configDir, 'settings.json'));
  const enabled = isRecord(settings) && isRecord(settings['enabledPlugins']) ? settings['enabledPlugins'] : {};
  const installed = await readJson(path.join(configDir, 'plugins', 'installed_plugins.json'));
  const plugins = isRecord(installed) && isRecord(installed['plugins']) ? installed['plugins'] : {};
  return Object.entries(plugins).flatMap(([id, installs]) => {
    if (enabled[id] !== true || !Array.isArray(installs)) return [];
    const name = id.split('@')[0] ?? id;
    const install = installs.find(
      (candidate): candidate is Json =>
        isRecord(candidate) &&
        typeof candidate['installPath'] === 'string' &&
        (candidate['scope'] === 'user' ||
          (typeof candidate['projectPath'] === 'string' &&
            folders.some((folder) => isWithin(folder, candidate['projectPath'] as string)))),
    );
    return install === undefined ? [] : [{ name, folder: install['installPath'] as string }];
  });
}

/**
 * Finds the skills and commands a session can run with `/name`, from the files Claude Code reads (ADR 0038): the
 * project's `.claude` folder, then the person's config folder, then each plugin the config folder turns on, as
 * `plugin:name`. A name found twice keeps the first. Lists are cached for 30 seconds by source, so opening the picker
 * again reads nothing. Files it can't read, or that aren't for the person to run, are left out.
 */
export class SlashCommandFinder {
  readonly #cache = new Map<string, CachedList>();
  readonly #now: () => number;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  async list(sources: SlashCommandSources): Promise<SlashCommand[]> {
    const key = JSON.stringify([sources.configDir, sources.folders]);
    const cached = this.#cache.get(key);
    const now = this.#now();
    if (cached !== undefined && now - cached.readAt < CACHE_MS) return cached.commands;
    const commands = await this.#read(sources);
    this.#cache.clear();
    this.#cache.set(key, { commands, readAt: now });
    return commands;
  }

  async #read({ configDir, folders }: SlashCommandSources): Promise<SlashCommand[]> {
    const projects = await Promise.all(folders.map((folder) => bothIn(path.join(folder, '.claude'), null)));
    const own = await bothIn(configDir, null);
    const plugins = await enabledPluginFolders(configDir, folders);
    const fromPlugins = await Promise.all(plugins.map(({ name, folder }) => bothIn(folder, name)));
    return uniqueSlashCommands([...projects.flat(), ...own, ...fromPlugins.flat()]);
  }
}
