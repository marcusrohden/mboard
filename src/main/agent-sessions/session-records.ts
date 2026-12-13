import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import type { AgentSessionRecord } from '../../domain';

const RECORD_FILE = /^\d+\.json$/;

/** Decides whether the process that wrote a record still runs. */
export interface Liveness {
  isAlive(pid: number, procStart: string | null): Promise<boolean>;
}

/**
 * The sessions Claude Code registered in `<configDir>/sessions/<pid>.json`. A record that can't be read, whose pid is
 * 1 or less (which would name a process group, launchd or every process), or whose pid belongs to another system,
 * such as a container sharing the folder, is skipped.
 */
export async function readSessionRecords(configDir: string, liveness: Liveness): Promise<AgentSessionRecord[]> {
  const folder = path.join(configDir, 'sessions');
  let files: string[];
  try {
    files = await readdir(folder);
  } catch {
    return [];
  }
  const records = await Promise.all(
    files
      .filter((file) => RECORD_FILE.test(file))
      .map((file) => readRecord(path.join(folder, file), configDir, liveness)),
  );
  return records.filter((record): record is AgentSessionRecord => record !== null);
}

async function readRecord(file: string, configDir: string, liveness: Liveness): Promise<AgentSessionRecord | null> {
  let raw: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(await readFile(file, 'utf8'));
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    raw = parsed as Record<string, unknown>;
  } catch {
    return null;
  }
  const pid = raw['pid'];
  const sessionId = raw['sessionId'];
  if (typeof sessionId !== 'string' || sessionId === '' || !Number.isInteger(pid) || (pid as number) <= 1) return null;
  if (typeof raw['pidDomain'] === 'string' && raw['pidDomain'] !== process.platform) return null;

  const procStart = text(raw['procStart']);
  return {
    configDir,
    pid: pid as number,
    sessionId,
    name: text(raw['name']),
    cwd: text(raw['cwd']),
    status: text(raw['status']),
    entrypoint: text(raw['entrypoint']),
    procStart,
    startedAt: epoch(raw['startedAt']),
    statusUpdatedAt: epoch(raw['statusUpdatedAt']) ?? epoch(raw['updatedAt']),
    hostSessionId: text(raw['hostSessionId']),
    spare: raw['spare'] === true,
    alive: await liveness.isAlive(pid as number, procStart),
  };
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

function epoch(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}
