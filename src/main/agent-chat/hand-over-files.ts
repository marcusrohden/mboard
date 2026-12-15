import { randomBytes } from 'node:crypto';
import { mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

const OWNER_ONLY_FILE = 0o600;
const OWNER_ONLY_FOLDER = 0o700;
/** How long a hand-over file is kept, for the agent to read it again, before a later one removes it. */
export const HAND_OVER_KEPT_MS = 7 * 24 * 60 * 60 * 1000;

export const HandOverMessage = {
  notWritten: "mboard couldn't write the prompt and its tasks for the agent to read.",
} as const;

/** What the hand-over files need from the rest of main. */
export interface HandOverFilesOptions {
  /** The private folder in mboard's app folder the files are kept in. */
  folder: string;
  /** Epoch milliseconds now. */
  now(): number;
  randomName?: () => string;
}

/** The name of the file each hand-over's folder holds. */
export const HAND_OVER_FILE_NAME = 'prompt.md';

/**
 * Files that hand Open agent's prompt and tasks to its agent when they are too long for a first message (ADR 0058):
 * each a private file in a private folder of its own, so the agent given that folder sees no other hand-over, written
 * once, and removed by a later hand-over once a week old.
 */
export class HandOverFiles {
  readonly #options: Required<HandOverFilesOptions>;

  constructor(options: HandOverFilesOptions) {
    this.#options = { randomName: () => randomBytes(8).toString('hex'), ...options };
  }

  /**
   * Writes `text` to a new private file in a new private folder of its own, and resolves with the file's path.
   *
   * @throws Error with a user-presentable message when the file can't be written.
   */
  async write(text: string): Promise<string> {
    try {
      await mkdir(this.#options.folder, { recursive: true, mode: OWNER_ONLY_FOLDER });
      await this.#removeOld();
      const own = path.join(this.#options.folder, this.#options.randomName());
      await mkdir(own, { mode: OWNER_ONLY_FOLDER });
      const file = path.join(own, HAND_OVER_FILE_NAME);
      await writeFile(file, text, { mode: OWNER_ONLY_FILE, flag: 'wx' });
      return file;
    } catch (error) {
      console.error('mboard could not hand over the Open agent prompt:', error);
      throw new Error(HandOverMessage.notWritten);
    }
  }

  async #removeOld(): Promise<void> {
    const cutoff = this.#options.now() - HAND_OVER_KEPT_MS;
    try {
      for (const name of await readdir(this.#options.folder)) {
        const entry = path.join(this.#options.folder, name);
        if ((await stat(entry)).mtimeMs < cutoff) await rm(entry, { recursive: true, force: true });
      }
    } catch (error) {
      console.error('mboard could not tidy up earlier Open agent hand-overs:', error);
    }
  }
}
