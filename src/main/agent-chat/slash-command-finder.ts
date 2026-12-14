import { lstat, open, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { MAX_SLASH_COMMANDS, slashCommandOf, uniqueSlashCommands, type SlashCommand } from '../../domain';

/** How long a list is reused before it is read again, so new skills show within a minute. */
const CACHE_MS = 30_000;
/** How many sessions' lists are kept, so switching between a few chats reads nothing. */
const MAX_CACHED_LISTS = 16;
/** How much of a skill or command file is read: its frontmatter and first lines are all that's used. */
const HEAD_BYTES = 16 * 1024;
/** The largest settings or plugin registry file read whole. */
const MAX_JSON_BYTES = 1024 * 1024;
/** How deep command folders are followed: `commands/a/b.md` is `/a:b`. */
const MAX_COMMAND_DEPTH = 3;
/** How many entries of one folder are looked at, so a vast folder can't hold the list up. */
const MAX_ENTRIES_PER_FOLDER = 200;
/** How many files one list reads at most, whatever the folders hold. */
const MAX_FILES_READ = 2 * MAX_SLASH_COMMANDS;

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

/**
 * The first `limit` bytes of a regular file, as text, or `null` for anything else: a folder, a device or pipe a link
 * points at, or a file that can't be read. Only the bytes asked for are read, however big the file.
 */
async function readHead(file: string, limit: number): Promise<string | null> {
  try {
    const info = await stat(file);
    if (!info.isFile()) return null;
    const handle = await open(file, 'r');
    try {
      const buffer = Buffer.alloc(Math.min(limit, info.size));
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
      return buffer.subarray(0, bytesRead).toString('utf8');
    } finally {
      await handle.close();
    }
  } catch {
    return null;
  }
}

/** A JSON file of at most `MAX_JSON_BYTES`, parsed, or `null` when it's missing, bigger or not JSON. */
async function readJson(file: string): Promise<unknown> {
  try {
    const info = await stat(file);
    if (!info.isFile() || info.size > MAX_JSON_BYTES) return null;
    const text = await readHead(file, MAX_JSON_BYTES);
    return text === null ? null : (JSON.parse(text) as unknown);
  } catch {
    return null;
  }
}

/** The first entries of a folder, by name, skipping hidden ones. */
async function namesIn(folder: string): Promise<string[]> {
  try {
    return (await readdir(folder))
      .filter((name) => !name.startsWith('.'))
      .sort()
      .slice(0, MAX_ENTRIES_PER_FOLDER);
  } catch {
    return [];
  }
}

/** Whether `entry` is a folder: through a link when `followLinks`, else only a real one. */
async function isFolder(entry: string, followLinks: boolean): Promise<boolean> {
  try {
    return (followLinks ? await stat(entry) : await lstat(entry)).isDirectory();
  } catch {
    return false;
  }
}

/** Whether `folder` is `parent` or inside it. */
function isWithin(folder: string, parent: string): boolean {
  const base = parent.replace(/\/+$/, '');
  return folder === base || folder.startsWith(`${base}/`);
}

/**
 * One reading of a session's commands, one file at a time, that stops once it has read `MAX_FILES_READ` files, so
 * no folder, however big or however linked, can make it read without end.
 */
class CommandReading {
  readonly found: SlashCommand[] = [];
  #filesLeft = MAX_FILES_READ;

  get isDone(): boolean {
    return this.#filesLeft <= 0;
  }

  async #read(file: string): Promise<string | null> {
    if (this.isDone) return null;
    this.#filesLeft -= 1;
    return readHead(file, HEAD_BYTES);
  }

  /** The skills in a `skills` folder: each folder in it, linked or not, with a `SKILL.md`. */
  async skillsIn(folder: string, namespace: string | null): Promise<void> {
    for (const name of await namesIn(folder)) {
      if (this.isDone) return;
      const skillFolder = path.join(folder, name);
      if (!(await isFolder(skillFolder, true))) continue;
      const content = await this.#read(path.join(skillFolder, 'SKILL.md'));
      const command = content === null ? null : slashCommandOf('skill', name, content, namespace);
      if (command !== null) this.found.push(command);
    }
  }

  /**
   * The commands in a `commands` folder: each markdown file, a file in a subfolder named `folder:file`. Only real
   * subfolders are followed, never links, so a project can't point the list at a vast folder elsewhere.
   */
  async commandsIn(folder: string, namespace: string | null, depth = 0): Promise<void> {
    for (const name of await namesIn(folder)) {
      if (this.isDone) return;
      const entry = path.join(folder, name);
      if (name.endsWith('.md')) {
        const content = await this.#read(entry);
        const command = content === null ? null : slashCommandOf('command', name.slice(0, -3), content, namespace);
        if (command !== null) this.found.push(command);
      } else if (depth + 1 < MAX_COMMAND_DEPTH && (await isFolder(entry, false))) {
        await this.commandsIn(entry, namespace === null ? name : `${namespace}:${name}`, depth + 1);
      }
    }
  }

  /** Both kinds in a folder that may hold `skills` and `commands`, such as `.claude` or a plugin's install folder. */
  async bothIn(folder: string, namespace: string | null): Promise<void> {
    await this.skillsIn(path.join(folder, 'skills'), namespace);
    await this.commandsIn(path.join(folder, 'commands'), namespace);
  }
}

/**
 * The install folders of the plugins the config folder turns on, as `installed_plugins.json` records them: the
 * person's own, and those installed for a project the session works in. Only absolute paths are taken.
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
        path.isAbsolute(candidate['installPath']) &&
        (candidate['scope'] === 'user' ||
          (typeof candidate['projectPath'] === 'string' &&
            folders.some((folder) => isWithin(folder, candidate['projectPath'] as string)))),
    );
    return install === undefined ? [] : [{ name, folder: path.resolve(install['installPath'] as string) }];
  });
}

/**
 * Finds the skills and commands a session can run with `/name`, from the files Claude Code reads (ADR 0038): the
 * project's `.claude` folder, then the person's config folder, then each plugin the config folder turns on, as
 * `plugin:name`. A name found twice keeps the first. It reads one file at a time, only regular files and only their
 * first 16 KB, at most 200 entries a folder and 1,000 files a list. Lists are cached for 30 seconds by source. Files
 * it can't read, or that aren't for the person to run, are left out.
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
    this.#cache.delete(key);
    if (this.#cache.size >= MAX_CACHED_LISTS) this.#cache.delete(this.#cache.keys().next().value ?? '');
    this.#cache.set(key, { commands, readAt: now });
    return commands;
  }

  async #read({ configDir, folders }: SlashCommandSources): Promise<SlashCommand[]> {
    const reading = new CommandReading();
    for (const folder of folders) await reading.bothIn(path.join(folder, '.claude'), null);
    await reading.bothIn(configDir, null);
    for (const { name, folder } of await enabledPluginFolders(configDir, folders)) {
      await reading.bothIn(folder, name);
    }
    return uniqueSlashCommands(reading.found);
  }
}
