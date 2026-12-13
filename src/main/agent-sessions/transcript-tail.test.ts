import { appendFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTemporaryFolder, removeTemporaryFolder } from '../test-support/temporary-folder';
import { TranscriptTail } from './transcript-tail';

let folder: string;
let file: string;

beforeEach(async () => {
  folder = await createTemporaryFolder('mboard-tail-');
  file = path.join(folder, 'session.jsonl');
});

afterEach(() => removeTemporaryFolder(folder));

describe('TranscriptTail', () => {
  it('returns only the entries appended since the last read', async () => {
    const tail = new TranscriptTail();
    await writeFile(file, '{"n":1}\n{"n":2}\n');
    expect(await tail.readNew(file)).toEqual([{ n: 1 }, { n: 2 }]);
    await appendFile(file, '{"n":3}\n');
    expect(await tail.readNew(file)).toEqual([{ n: 3 }]);
    expect(await tail.readNew(file)).toEqual([]);
  });

  it('says when a read started afresh: the first one, a gap too big to read whole, or a file that shrank', async () => {
    const tail = new TranscriptTail();
    await writeFile(file, '{"n":1}\n');
    expect((await tail.read(file))?.restarted).toBe(true);
    await appendFile(file, '{"n":2}\n');
    expect(await tail.read(file)).toEqual({ entries: [{ n: 2 }], restarted: false });
    await appendFile(file, `${JSON.stringify({ pad: 'x'.repeat(600 * 1024) })}\n{"n":3}\n`);
    expect(await tail.read(file)).toEqual({ entries: [{ n: 3 }], restarted: true });
    await writeFile(file, '{"n":4}\n');
    expect(await tail.read(file)).toEqual({ entries: [{ n: 4 }], restarted: true });
  });

  it('keeps an unfinished line, and a character split across reads, until the line ends', async () => {
    const tail = new TranscriptTail();
    const line = Buffer.from('{"text":"héllo"}\n');
    const splitInsideCharacter = line.indexOf(0xc3) + 1;
    await writeFile(file, line.subarray(0, splitInsideCharacter));
    expect(await tail.readNew(file)).toEqual([]);
    await appendFile(file, line.subarray(splitInsideCharacter));
    expect(await tail.readNew(file)).toEqual([{ text: 'héllo' }]);
  });

  it('starts again from the top when the file shrinks', async () => {
    const tail = new TranscriptTail();
    await writeFile(file, '{"n":1}\n{"n":2}\n');
    await tail.readNew(file);
    await writeFile(file, '{"n":9}\n');
    expect(await tail.readNew(file)).toEqual([{ n: 9 }]);
  });

  it('reads only the tail of a large file the first time, skipping the cut line', async () => {
    const tail = new TranscriptTail();
    const filler = `{"pad":"${'x'.repeat(1000)}"}\n`;
    await writeFile(file, `${filler.repeat(600)}{"last":true}\n`);
    const entries = await tail.readNew(file);
    expect(entries?.at(-1)).toEqual({ last: true });
    expect(entries?.length).toBeLessThan(600);
  });

  it('reads only the tail of what was added while nobody watched, when that is a lot', async () => {
    const tail = new TranscriptTail();
    await writeFile(file, '{"n":1}\n');
    await tail.readNew(file);
    const filler = `{"pad":"${'x'.repeat(1000)}"}\n`;
    await appendFile(file, `${filler.repeat(1200)}{"latest":true}\n`);
    const entries = await tail.readNew(file);
    expect(entries?.at(-1)).toEqual({ latest: true });
    expect(entries?.length).toBeLessThan(600);
  });

  it('skips lines that are not JSON, and forgets a file that is gone', async () => {
    const tail = new TranscriptTail();
    await writeFile(file, 'not json\n{"ok":1}\n');
    expect(await tail.readNew(file)).toEqual([{ ok: 1 }]);
    expect(await tail.readNew(path.join(folder, 'missing.jsonl'))).toBeNull();
    expect(tail.size).toBe(1);
  });
});
