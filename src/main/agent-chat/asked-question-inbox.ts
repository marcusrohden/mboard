import { open, readdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import {
  ASKED_QUESTION_FILE_PREFIX,
  MAX_ASKED_QUESTION_BYTES,
  readAskedQuestion,
  type AskedQuestion,
} from '../../domain';

/** How long a saved question is kept when no conversation ever showed it answered, in milliseconds. */
const KEEP_MS = 24 * 60 * 60 * 1000;
/** How long a file that doesn't parse is taken to be still being written, in milliseconds. */
const WRITING_MS = 10_000;

interface Saved {
  file: string;
  modifiedAt: number;
  asked: AskedQuestion | null;
}

/**
 * The folder the question hook saves each question Claude asks to (ADR 0040), read for the chat drawer. A session
 * waits on one question at a time, so only its latest counts: an earlier one, or one the transcript already holds,
 * has been answered, and its file is removed. So is any file older than a day, and any that isn't a question mboard
 * can show.
 */
export class AskedQuestionInbox {
  readonly #folder: string;
  readonly #now: () => number;

  constructor(options: { folder: string; now: () => number }) {
    this.#folder = options.folder;
    this.#now = options.now;
  }

  /**
   * The latest question the session `sessionId` asked, unless the transcript holds it already by `isInTranscript`, or
   * `null` when there is none.
   */
  async latest(sessionId: string, isInTranscript: (toolUseId: string) => boolean): Promise<AskedQuestion | null> {
    const kept = await this.#withoutStale();
    const ofSession = kept.filter((saved) => saved.asked?.sessionId === sessionId);
    const newest = ofSession.reduce<Saved | null>(
      (latest, saved) => (latest === null || saved.modifiedAt >= latest.modifiedAt ? saved : latest),
      null,
    );
    const answered = ofSession.filter(
      (saved) => saved !== newest || (saved.asked !== null && isInTranscript(saved.asked.toolUseId)),
    );
    await removeAll(answered);
    return newest === null || answered.includes(newest) ? null : newest.asked;
  }

  /** Removes the files older than a day and those that aren't questions, whichever session asked them. */
  async sweep(): Promise<void> {
    await this.#withoutStale();
  }

  /** Every saved question, after removing those older than a day and files that aren't questions. */
  async #withoutStale(): Promise<Saved[]> {
    const all = await this.#readAll();
    const isStale = (saved: Saved): boolean => saved.asked === null || this.#now() - saved.modifiedAt > KEEP_MS;
    await removeAll(all.filter(isStale));
    return all.filter((saved) => !isStale(saved));
  }

  async #readAll(): Promise<Saved[]> {
    let names: string[];
    try {
      names = await readdir(this.#folder);
    } catch {
      return [];
    }
    const files = names.filter((name) => name.startsWith(ASKED_QUESTION_FILE_PREFIX));
    const now = this.#now();
    const saved = await Promise.all(files.map((name) => readSaved(path.join(this.#folder, name), now)));
    return saved.filter((entry): entry is Saved => entry !== null);
  }
}

/**
 * One saved question, or `null` when it is gone, or doesn't parse yet because the hook is still writing it. One that
 * still doesn't parse after a few seconds, or is too large to be a question, reads as no question, to be removed.
 */
async function readSaved(file: string, now: number): Promise<Saved | null> {
  let modifiedAt: number;
  let text: string;
  try {
    const { size, mtimeMs } = await stat(file);
    modifiedAt = mtimeMs;
    if (size > MAX_ASKED_QUESTION_BYTES) return { file, modifiedAt, asked: null };
    text = await readText(file, size);
  } catch {
    return null;
  }
  try {
    return { file, modifiedAt, asked: readAskedQuestion(JSON.parse(text)) };
  } catch {
    return now - modifiedAt > WRITING_MS ? { file, modifiedAt, asked: null } : null;
  }
}

async function removeAll(saved: readonly Saved[]): Promise<void> {
  await Promise.all(saved.map(({ file }) => rm(file, { force: true }).catch(() => undefined)));
}

async function readText(file: string, size: number): Promise<string> {
  const handle = await open(file, 'r');
  try {
    const buffer = Buffer.alloc(size);
    const { bytesRead } = await handle.read(buffer, 0, size, 0);
    return buffer.subarray(0, bytesRead).toString('utf8');
  } finally {
    await handle.close();
  }
}
