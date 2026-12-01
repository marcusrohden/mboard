import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { isRecord } from '../../domain';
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

/** Which board folder the fired keys of an earlier mboard belong to: the one its `settings.json` kept, if any. */
export type LegacyRemindersBoard = () => Promise<string | null>;

const NO_LEGACY_BOARD: LegacyRemindersBoard = async () => null;

/**
 * Keeps fired reminder keys in `reminders.json`, for each board folder on its own, so switching profile never
 * forgets another board's reminders (ADR 0019). A missing, unreadable or malformed file reads as "nothing has
 * fired". The keys an earlier mboard kept for its one board are kept aside until that board, `legacyBoard`, is
 * first asked about, and then become its own, so no other board can prune them. Reads and writes run one at a
 * time, and writes go to a temporary file first and are renamed into place, so a crash never leaves half a file.
 */
export function createFileFiredKeysStore(
  userDataPath: string,
  legacyBoard: LegacyRemindersBoard = NO_LEGACY_BOARD,
): FiredKeysStore {
  const filePath = path.join(userDataPath, REMINDERS_FILE_NAME);
  const queue = new SerialQueue();

  async function isLegacyBoard(boardPath: string): Promise<boolean> {
    try {
      const legacyBoardPath = await legacyBoard();
      return legacyBoardPath !== null && path.resolve(legacyBoardPath) === path.resolve(boardPath);
    } catch (error) {
      console.error('mboard could not tell which board its earlier reminders belong to:', error);
      return false;
    }
  }

  async function load(boardPath: string): Promise<Set<string>> {
    const file = await readRemindersFile(filePath);
    const ownKeys = file.boards[boardPath];
    if (ownKeys !== undefined || file.legacyKeys === null || !(await isLegacyBoard(boardPath))) {
      return new Set(ownKeys ?? []);
    }
    const adopted: RemindersFile = { boards: { ...file.boards, [boardPath]: file.legacyKeys }, legacyKeys: null };
    await writeRemindersFile(filePath, adopted).catch((error: unknown) => {
      console.error('mboard could not give its earlier fired reminders to their board:', error);
    });
    return new Set(file.legacyKeys);
  }

  async function save(boardPath: string, keys: ReadonlySet<string>): Promise<void> {
    const file = await readRemindersFile(filePath);
    await writeRemindersFile(filePath, { ...file, boards: { ...file.boards, [boardPath]: [...keys] } });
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

function sortedBoards(boards: FiredKeysByBoard): FiredKeysByBoard {
  return Object.fromEntries(Object.entries(boards).map(([board, keys]) => [board, [...keys].sort()]));
}

async function writeRemindersFile(filePath: string, { boards, legacyKeys }: RemindersFile): Promise<void> {
  const temporaryPath = `${filePath}.${process.pid}.tmp`;
  const saved =
    legacyKeys === null ? { boards: sortedBoards(boards) } : { boards: sortedBoards(boards), firedKeys: legacyKeys };
  const contents = `${JSON.stringify(saved, null, 2)}\n`;
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(temporaryPath, contents, 'utf8');
  await rename(temporaryPath, filePath);
}
