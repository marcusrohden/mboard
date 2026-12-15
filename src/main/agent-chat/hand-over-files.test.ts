import { readFile, readdir, stat, utimes, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTemporaryFolder, removeTemporaryFolder } from '../test-support/temporary-folder';
import { HAND_OVER_KEPT_MS, HandOverFiles, HandOverMessage } from './hand-over-files';

describe('HandOverFiles', () => {
  let userData: string;
  let folder: string;
  let names: number;

  beforeEach(async () => {
    userData = await createTemporaryFolder('mboard-hand-overs-');
    folder = path.join(userData, 'open-agent-prompts');
    names = 0;
  });

  afterEach(async () => {
    await removeTemporaryFolder(userData);
  });

  function handOvers(now = Date.now()): HandOverFiles {
    return new HandOverFiles({ folder, now: () => now, randomName: () => `n${(names += 1)}` });
  }

  it('writes each hand-over to a private file in a private folder of its own, so an agent sees no other', async () => {
    const first = await handOvers().write('Prompt and tasks');
    const second = await handOvers().write('Again');
    expect(first).toBe(path.join(folder, 'n1', 'prompt.md'));
    expect(await readFile(first, 'utf8')).toBe('Prompt and tasks');
    expect((await stat(first)).mode & 0o777).toBe(0o600);
    expect((await stat(path.dirname(first))).mode & 0o777).toBe(0o700);
    expect((await stat(folder)).mode & 0o777).toBe(0o700);
    expect(await readdir(path.dirname(first))).toEqual(['prompt.md']);
    expect(await readFile(second, 'utf8')).toBe('Again');
  });

  it('says so in plain words when it can’t write', async () => {
    await writeFile(path.join(userData, 'blocked'), 'a file, not a folder');
    const blocked = new HandOverFiles({ folder: path.join(userData, 'blocked', 'inside'), now: () => Date.now() });
    await expect(blocked.write('Text')).rejects.toThrow(HandOverMessage.notWritten);
  });

  it('removes hand-overs a week old when it writes another', async () => {
    const now = Date.now();
    await handOvers(now).write('Old');
    const old = path.join(folder, 'n1');
    const aWeekAgo = new Date(now - HAND_OVER_KEPT_MS - 1000);
    await utimes(old, aWeekAgo, aWeekAgo);
    await writeFile(path.join(folder, 'recent.md'), 'Recent');
    await handOvers(now).write('New');
    expect((await readdir(folder)).sort()).toEqual(['n2', 'recent.md']);
  });
});
