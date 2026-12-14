import { access } from 'node:fs/promises';
import path from 'node:path';

/** How many folders' answers are kept before the cache starts over, so memory stays flat however long mboard runs. */
const MAX_CACHED_FOLDERS = 1_000;
/** How long a folder found in no repository is believed, so one that becomes a repository is soon seen as one. */
const NO_ROOT_TTL_MS = 30_000;

interface CachedRoot {
  root: string | null;
  /** When a `null` answer stops being believed, as the clock reads; a root found is believed until the cache resets. */
  expiresAt: number;
}

/**
 * Finds the project a folder belongs to: the nearest folder at or above it holding `.git`, a folder in a clone or a
 * file in a worktree. Answers are cached by folder, since sessions ask the same few on every poll; a folder found in
 * no repository is asked again after a while, as when an agent creates a project and then runs `git init` in it.
 */
export class ProjectRoots {
  readonly #cache = new Map<string, CachedRoot>();
  readonly #now: () => number;

  constructor(now: () => number = Date.now) {
    this.#now = now;
  }

  /** The project root `folder` is in, or `null` when no folder at or above it holds `.git`. */
  async rootOf(folder: string): Promise<string | null> {
    const now = this.#now();
    const cached = this.#cache.get(folder);
    if (cached !== undefined && (cached.root !== null || now < cached.expiresAt)) return cached.root;
    const root = await findRoot(path.resolve(folder));
    if (this.#cache.size >= MAX_CACHED_FOLDERS) this.#cache.clear();
    this.#cache.set(folder, { root, expiresAt: now + NO_ROOT_TTL_MS });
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
