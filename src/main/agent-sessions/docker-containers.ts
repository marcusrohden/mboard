import { execFile } from 'node:child_process';
import { access, constants } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { parseDockerContainers, type DockerContainer } from '../../domain';

const execFileAsync = promisify(execFile);
const DOCKER_TIMEOUT_MS = 5000;
const REFRESH_MS = 5000;
const LOCATE_RETRY_MS = 60_000;
const PS_ARGS = ['ps', '--format', '{{json .}}'] as const;

/** Where Docker Desktop, Homebrew, OrbStack and Colima put the `docker` command, for an app opened from Finder. */
export function dockerCandidates(home: string): string[] {
  return [
    '/usr/local/bin/docker',
    '/opt/homebrew/bin/docker',
    path.join(home, '.docker', 'bin', 'docker'),
    path.join(home, '.orbstack', 'bin', 'docker'),
    '/Applications/Docker.app/Contents/Resources/bin/docker',
  ];
}

/** What the lister needs: where to look for `docker`, how to run it, and a clock that always runs, in milliseconds. */
export interface DockerContainersOptions {
  candidates: readonly string[];
  isExecutable?: (file: string) => Promise<boolean>;
  run?: (bin: string, args: readonly string[]) => Promise<string>;
  elapsed?: () => number;
}

async function isExecutableFile(file: string): Promise<boolean> {
  try {
    await access(file, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

async function runDocker(bin: string, args: readonly string[]): Promise<string> {
  const { stdout } = await execFileAsync(bin, [...args], { timeout: DOCKER_TIMEOUT_MS });
  return stdout;
}

/**
 * The Docker containers running on this Mac, for the agents city's pool (ADR 0030). It runs `docker ps` at most every
 * five seconds, however often the Agents view polls, and keeps the answer in between. When Docker isn't installed or
 * isn't running there are simply no containers: nothing fails, and a missing `docker` is looked for again only after
 * a minute.
 */
export class DockerContainers {
  readonly #options: Required<DockerContainersOptions>;
  #bin: string | null = null;
  #locateAgainAt = 0;
  #containers: DockerContainer[] = [];
  #refreshAt = 0;
  #refreshing: Promise<DockerContainer[]> | null = null;

  constructor(options: DockerContainersOptions) {
    this.#options = { isExecutable: isExecutableFile, run: runDocker, elapsed: () => performance.now(), ...options };
  }

  /** The running containers, read again when the last answer is more than five seconds old. */
  list(): Promise<DockerContainer[]> {
    if (this.#options.elapsed() < this.#refreshAt) return Promise.resolve(this.#containers);
    this.#refreshing ??= this.#refresh().finally(() => {
      this.#refreshing = null;
    });
    return this.#refreshing;
  }

  async #refresh(): Promise<DockerContainer[]> {
    this.#refreshAt = this.#options.elapsed() + REFRESH_MS;
    const bin = await this.#locate();
    if (bin === null) {
      this.#containers = [];
      return this.#containers;
    }
    try {
      this.#containers = parseDockerContainers(await this.#options.run(bin, PS_ARGS));
    } catch {
      this.#containers = [];
    }
    return this.#containers;
  }

  async #locate(): Promise<string | null> {
    if (this.#bin !== null) return this.#bin;
    if (this.#options.elapsed() < this.#locateAgainAt) return null;
    for (const candidate of this.#options.candidates) {
      if (await this.#options.isExecutable(candidate)) {
        this.#bin = candidate;
        return candidate;
      }
    }
    this.#locateAgainAt = this.#options.elapsed() + LOCATE_RETRY_MS;
    return null;
  }
}
