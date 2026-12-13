/**
 * The Docker containers running on this Mac, which the agents city shows swimming in its pool (ADR 0030). These are
 * the pure rules for reading what `docker ps --format '{{json .}}'` prints.
 */
import { withoutControlCharacters } from './agentChat';
import { isRecord } from './records';

/** A running Docker container: its short id, its first name and its image. */
export interface DockerContainer {
  id: string;
  name: string;
  image: string;
}

/** The most containers the pool shows. */
export const MAX_DOCKER_CONTAINERS = 24;

const MAX_FIELD_LENGTH = 200;

function field(value: unknown): string {
  return typeof value === 'string' ? withoutControlCharacters(value).trim().slice(0, MAX_FIELD_LENGTH) : '';
}

function containerOf(line: string): DockerContainer | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return null;
  }
  if (!isRecord(parsed)) return null;
  const state = parsed['State'];
  if (state !== undefined && state !== 'running') return null;
  const id = field(parsed['ID']);
  if (id === '') return null;
  const name = field(parsed['Names']).split(',')[0]?.trim() ?? '';
  return { id, name: name === '' ? id : name, image: field(parsed['Image']) };
}

/**
 * The running containers in `docker ps` JSON output, one object a line, in the order Docker gave them, at most
 * `MAX_DOCKER_CONTAINERS`. Lines that aren't a running container with an id are skipped.
 */
export function parseDockerContainers(output: string): DockerContainer[] {
  return output
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map(containerOf)
    .filter((container): container is DockerContainer => container !== null)
    .slice(0, MAX_DOCKER_CONTAINERS);
}
