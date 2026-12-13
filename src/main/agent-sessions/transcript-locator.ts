import { access, readdir } from 'node:fs/promises';
import path from 'node:path';
import { claudeProjectSlug } from '../../domain';

const MISS_BACKOFF_MS = 10_000;

/** A session's transcript, and the folder beside it that holds its subagents. */
export interface TranscriptLocation {
  transcript: string;
  sessionFolder: string;
}

/**
 * Finds a session's transcript under `<configDir>/projects/<project>/`.
 *
 * The project folder is normally named after the session's folder, so that guess comes first. A session can move
 * to another folder after it started, so a miss searches every project folder. Finds are kept; a miss waits ten
 * seconds before searching again, so a session that hasn't written yet doesn't cost a full search every poll.
 */
export class TranscriptLocator {
  readonly #found = new Map<string, TranscriptLocation>();
  readonly #missedAt = new Map<string, number>();
  readonly #now: () => number;

  constructor(now: () => number) {
    this.#now = now;
  }

  async locate(configDir: string, sessionId: string, cwd: string | null): Promise<TranscriptLocation | null> {
    const key = `${configDir}\u0000${sessionId}`;
    const found = this.#found.get(key);
    if (found !== undefined && (await exists(found.transcript))) return found;
    this.#found.delete(key);

    const missedAt = this.#missedAt.get(key);
    if (missedAt !== undefined && this.#now() - missedAt < MISS_BACKOFF_MS) return null;

    const location =
      (await this.#inCwdProject(configDir, sessionId, cwd)) ?? (await this.#inAnyProject(configDir, sessionId));
    if (location === null) this.#missedAt.set(key, this.#now());
    else {
      this.#found.set(key, location);
      this.#missedAt.delete(key);
    }
    return location;
  }

  forget(configDir: string, sessionId: string): void {
    const key = `${configDir}\u0000${sessionId}`;
    this.#found.delete(key);
    this.#missedAt.delete(key);
  }

  async #inCwdProject(configDir: string, sessionId: string, cwd: string | null): Promise<TranscriptLocation | null> {
    if (cwd === null) return null;
    const candidate = locationIn(path.join(configDir, 'projects', claudeProjectSlug(cwd)), sessionId);
    return (await exists(candidate.transcript)) ? candidate : null;
  }

  async #inAnyProject(configDir: string, sessionId: string): Promise<TranscriptLocation | null> {
    const projectsFolder = path.join(configDir, 'projects');
    let projects: string[];
    try {
      projects = await readdir(projectsFolder);
    } catch {
      return null;
    }
    const candidates = projects.map((project) => locationIn(path.join(projectsFolder, project), sessionId));
    const present = await Promise.all(candidates.map((candidate) => exists(candidate.transcript)));
    return candidates[present.indexOf(true)] ?? null;
  }
}

function locationIn(projectFolder: string, sessionId: string): TranscriptLocation {
  return {
    transcript: path.join(projectFolder, `${sessionId}.jsonl`),
    sessionFolder: path.join(projectFolder, sessionId),
  };
}

async function exists(file: string): Promise<boolean> {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}
