import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { SerialQueue } from '../fs/serial-queue';
import type { FiredKeysStore } from './adapters';

export const REMINDERS_FILE_NAME = 'reminders.json';

/** The fired keys of each board folder, as `reminders.json` keeps them. */
type FiredKeysByBoard = Record<string, string[]>;

/**
 * What `reminders.json` held: the fired keys of each board, and the keys an earlier mboard kept for its one board,
 * before there were profiles, when the file still has them.
 */
interface RemindersFile {
  boards: FiredKeysByBoard;
  legacyKeys: string[] | null;
}

const EMPTY_FILE: RemindersFile = { boards: {}, legacyKeys: null };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readKeys(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((key): key is string => typeof key === 'string') : [];
}

function parseRemindersFile(parsed: unknown): RemindersFile {
  if (!isRecord(parsed)) return EMPTY_FILE;
  const boards = isRecord(parsed['boards'])
    ? Object.fromEntries(Object.entries(parsed['boards']).map(([board, keys]) => [board, readKeys(keys)]))
    : {};
  const legacyKeys = Array.isArray(parsed['firedKeys']) ? readKeys(parsed['firedKeys']) : null;
  return { boards, legacyKeys };
}

/**
 * Keeps fired reminder keys in `reminders.json`, for each board folder on its own, so switching profile never
 * forgets another board's reminders (ADR 0019). A missing, unreadable or malformed file reads as "nothing has
 * fired". The keys an earlier mboard kept for its one board are adopted by the first board asked about, which is
 * that same board, since it opens first after the update. Reads and writes run one at a time, and writes go to a
 * temporary file first and are renamed into place, so a crash never leaves half a file.
 */
export function createFileFiredKeysStore(userDataPath: string): FiredKeysStore {
  const filePath = path.join(userDataPath, REMINDERS_FILE_NAME);
  const queue = new SerialQueue();

  async function load(boardPath: string): Promise<Set<string>> {
    const { boards, legacyKeys } = await readRemindersFile(filePath);
    const keys = boards[boardPath] ?? legacyKeys ?? [];
    if (legacyKeys !== null) {
      await writeRemindersFile(filePath, { ...boards, [boardPath]: [...keys].sort() }).catch((error: unknown) => {
        console.error('mboard could not give its fired reminders to the open board:', error);
      });
    }
    return new Set(keys);
  }

  async function save(boardPath: string, keys: ReadonlySet<string>): Promise<void> {
    const { boards } = await readRemindersFile(filePath);
    await writeRemindersFile(filePath, { ...boards, [boardPath]: [...keys].sort() });
  }

  return {
    load: (boardPath) => queue.run(() => load(boardPath)),
    save: (boardPath, keys) => queue.run(() => save(boardPath, keys)),
  };
}

async function readRemindersFile(filePath: string): Promise<RemindersFile> {
  try {
    return parseRemindersFile(JSON.parse(await readFile(filePath, 'utf8')));
  } catch {
    return EMPTY_FILE;
  }
}

async function writeRemindersFile(filePath: string, boards: FiredKeysByBoard): Promise<void> {
  const temporaryPath = `${filePath}.${process.pid}.tmp`;
  const contents = `${JSON.stringify({ boards }, null, 2)}\n`;
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(temporaryPath, contents, 'utf8');
  await rename(temporaryPath, filePath);
}
