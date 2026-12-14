import { access } from 'node:fs/promises';
import path from 'node:path';

/** How many folders' answers are kept before the cache starts over, so memory stays flat however long mboard runs. */
const MAX_CACHED_FOLDERS = 1_000;

/**
 * Finds the project a folder belongs to: the nearest folder at or above it holding `.git`, a folder in a clone or a
 * file in a worktree. Answers are cached by folder, since sessions ask the same few on every poll.
 */
export class ProjectRoots {
  readonly #cache = new Map<string, string | null>();

  /** The project root `folder` is in, or `null` when no folder at or above it holds `.git`. */
  async rootOf(folder: string): Promise<string | null> {
    const cached = this.#cache.get(folder);
    if (cached !== undefined) return cached;
    const root = await findRoot(path.resolve(folder));
    if (this.#cache.size >= MAX_CACHED_FOLDERS) this.#cache.clear();
    this.#cache.set(folder, root);
    return root;
  }
}

async function findRoot(folder: string): Promise<string | null> {
  for (let current = folder; ; current = path.dirname(current)) {
    if (await exists(path.join(current, '.git'))) return current;
    if (path.dirname(current) === current) return null;
  }
}

async function exists(file: string): Promise<boolean> {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}
