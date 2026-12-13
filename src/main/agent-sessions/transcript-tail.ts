import { open, stat } from 'node:fs/promises';

const MAX_READ_BYTES = 512 * 1024;
const NEWLINE = 0x0a;

interface TrackedFile {
  offset: number;
  pending: Buffer;
}

/**
 * Reads the entries appended to JSONL transcripts since the last read.
 *
 * Each file is followed by byte offset, so a poll reads only what was written since. Lines are split on raw bytes,
 * and an unfinished last line is kept as bytes, so a character split across two reads is decoded whole. No read
 * takes more than the last 512 KiB: not the first read of a large file, not the gap after the view was closed for
 * hours, and not a file that shrank. The Agents view needs what a session is doing now, not its history.
 */
export class TranscriptTail {
  readonly #files = new Map<string, TrackedFile>();

  /** The entries appended since the last read, or `null` when the file is gone. Lines that aren't JSON are skipped. */
  async readNew(file: string): Promise<unknown[] | null> {
    return (await this.read(file))?.entries ?? null;
  }

  /**
   * Like `readNew`, and says whether this read started afresh: the first read, a gap too big to read whole, or a
   * file that shrank. Whatever was folded from earlier reads may then have missed entries in between.
   */
  async read(file: string): Promise<{ entries: unknown[]; restarted: boolean } | null> {
    let size: number;
    try {
      size = (await stat(file)).size;
    } catch {
      this.forget(file);
      return null;
    }

    const tracked = this.#files.get(file);
    const { start, pending, skipFirstLine } = readPlan(tracked, size);
    const restarted = tracked === undefined || start !== tracked.offset;
    if (start >= size) return { entries: [], restarted };

    const bytes = Buffer.concat([pending, await readRange(file, start, size)]);
    const lastNewline = bytes.lastIndexOf(NEWLINE);
    const complete = lastNewline === -1 ? Buffer.alloc(0) : bytes.subarray(0, lastNewline + 1);
    this.#files.set(file, { offset: size, pending: Buffer.from(bytes.subarray(lastNewline + 1)) });

    const lines = complete.toString('utf8').split('\n');
    return { entries: parseLines(skipFirstLine ? lines.slice(1) : lines), restarted };
  }

  forget(file: string): void {
    this.#files.delete(file);
  }

  /** How many files are followed, for checking that memory stays flat. */
  get size(): number {
    return this.#files.size;
  }
}

function readPlan(
  tracked: TrackedFile | undefined,
  size: number,
): { start: number; pending: Buffer; skipFirstLine: boolean } {
  const tooFarBehind = tracked !== undefined && size - tracked.offset > MAX_READ_BYTES;
  if (tracked === undefined || tooFarBehind || size < tracked.offset) {
    const start = Math.max(0, size - MAX_READ_BYTES);
    return { start, pending: Buffer.alloc(0), skipFirstLine: start > 0 };
  }
  return { start: tracked.offset, pending: tracked.pending, skipFirstLine: false };
}

async function readRange(file: string, start: number, end: number): Promise<Buffer> {
  const handle = await open(file, 'r');
  try {
    const buffer = Buffer.alloc(end - start);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, start);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

function parseLines(lines: readonly string[]): unknown[] {
  const entries: unknown[] = [];
  for (const line of lines) {
    if (line.trim() === '') continue;
    try {
      entries.push(JSON.parse(line));
    } catch {
      continue;
    }
  }
  return entries;
}
