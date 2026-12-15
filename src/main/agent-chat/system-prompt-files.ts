import { createHash, randomBytes } from 'node:crypto';
import { link, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { systemPromptHint } from '../../domain';
import { isNotFound } from '../fs/fs-errors';

const OWNER_ONLY_FILE = 0o600;
const FILE_NAME = /^[0-9a-f]{32}\.md$/;
const MAX_HINT_FILES = 64;

export const SystemPromptMessage = {
  notWritten:
    "mboard couldn't write the system prompt for the agent. Check there's room on your Mac and start it again.",
} as const;

/** What the system prompt files need from the rest of main. */
export interface SystemPromptFilesOptions {
  /** The folder in mboard's app folder the files are kept in. */
  folder: string;
  /** The system prompt kept now, or `null` when none is. */
  currentPrompt(): Promise<string | null>;
}

/**
 * The files Claude Code reads the agents' system prompt from (ADR 0057), one for each prompt's text, named by its
 * hash, so a file is never changed once written: an agent started before the prompt changed keeps reading what it
 * started with. Claude takes the file with `--append-system-prompt-file`, because Herdr refuses to type a prompt
 * holding line breaks into the shell. The same files give each running agent's details a hint of its prompt, read
 * from the command line it was started with, and only from this folder.
 */
export class SystemPromptFiles {
  readonly #options: SystemPromptFilesOptions;
  readonly #hints = new Map<string, string | null>();

  constructor(options: SystemPromptFilesOptions) {
    this.#options = options;
  }

  /**
   * The file holding the system prompt kept now, written if it isn't yet, or `null` when none is kept. It is written
   * whole under another name, then linked into place, so a write cut short never leaves a file under the prompt's name.
   *
   * @throws Error with a user-presentable message when the file can't be written.
   */
  async fileForCurrent(): Promise<string | null> {
    const prompt = await this.#options.currentPrompt();
    if (prompt === null) return null;
    const name = `${createHash('sha256').update(prompt).digest('hex').slice(0, 32)}.md`;
    const file = path.join(this.#options.folder, name);
    const draft = path.join(this.#options.folder, `.${randomBytes(8).toString('hex')}.tmp`);
    try {
      await mkdir(this.#options.folder, { recursive: true });
      await writeFile(draft, prompt, { mode: OWNER_ONLY_FILE, flag: 'wx' });
      await link(draft, file).catch((error: unknown) => {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      });
      return file;
    } catch (error) {
      console.error('mboard could not write the agents’ system prompt:', error);
      throw new Error(SystemPromptMessage.notWritten);
    } finally {
      await rm(draft, { force: true }).catch(() => undefined);
    }
  }

  /**
   * A hint of the system prompt in the file of this folder that `commandLine`, a process's arguments as `ps` prints
   * them, names, or `null` when it names none, or the file can't be read.
   */
  async hintFor(commandLine: string): Promise<string | null> {
    const file = this.#fileIn(commandLine);
    if (file === null) return null;
    const known = this.#hints.get(file);
    if (known !== undefined) return known;
    const hint = await this.#readHint(file);
    if (this.#hints.size >= MAX_HINT_FILES) this.#hints.clear();
    this.#hints.set(file, hint);
    return hint;
  }

  #fileIn(commandLine: string): string | null {
    const prefix = `${this.#options.folder}${path.sep}`;
    const start = commandLine.indexOf(prefix);
    if (start === -1) return null;
    const name = commandLine.slice(start + prefix.length, start + prefix.length + 35);
    return FILE_NAME.test(name) ? path.join(this.#options.folder, name) : null;
  }

  async #readHint(file: string): Promise<string | null> {
    try {
      return systemPromptHint(await readFile(file, 'utf8'));
    } catch (error) {
      if (!isNotFound(error)) console.error('mboard could not read an agent’s system prompt:', error);
      return null;
    }
  }
}
