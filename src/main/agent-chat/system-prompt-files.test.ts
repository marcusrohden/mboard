import { readFile, readdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTemporaryFolder, removeTemporaryFolder } from '../test-support/temporary-folder';
import { SystemPromptFiles, SystemPromptMessage } from './system-prompt-files';

describe('SystemPromptFiles', () => {
  let userData: string;
  let folder: string;
  let prompt: string | null;

  function files(): SystemPromptFiles {
    return new SystemPromptFiles({ folder, currentPrompt: async () => prompt });
  }

  beforeEach(async () => {
    userData = await createTemporaryFolder('mboard-system-prompts-');
    folder = path.join(userData, 'Application Support', 'system-prompts');
    prompt = 'Use pnpm.\nNever push.';
  });

  afterEach(async () => {
    await removeTemporaryFolder(userData);
  });

  it('writes the prompt kept now to a private file named by its text, once', async () => {
    const file = await files().fileForCurrent();
    expect(file).not.toBeNull();
    expect(path.dirname(file ?? '')).toBe(folder);
    expect(path.basename(file ?? '')).toMatch(/^[0-9a-f]{32}\.md$/);
    expect(await readFile(file ?? '', 'utf8')).toBe('Use pnpm.\nNever push.');
    expect((await stat(file ?? '')).mode & 0o777).toBe(0o600);
    expect(await files().fileForCurrent()).toBe(file);
    expect(await readdir(folder)).toHaveLength(1);
  });

  it('keeps the file of an earlier prompt, so an agent started with it still reads it', async () => {
    const first = await files().fileForCurrent();
    prompt = 'Something else.';
    const second = await files().fileForCurrent();
    expect(second).not.toBe(first);
    expect(await readFile(first ?? '', 'utf8')).toBe('Use pnpm.\nNever push.');
  });

  it('leaves no file under the prompt’s name when the write fails, and says so in plain words', async () => {
    await writeFile(path.join(userData, 'blocked'), 'a file, not a folder');
    folder = path.join(userData, 'blocked', 'system-prompts');
    await expect(files().fileForCurrent()).rejects.toThrow(SystemPromptMessage.notWritten);
  });

  it('names no file when no prompt is kept', async () => {
    prompt = null;
    expect(await files().fileForCurrent()).toBeNull();
  });

  it('hints at the prompt in the file of its folder that a command line names', async () => {
    const file = await files().fileForCurrent();
    const hints = files();
    expect(await hints.hintFor(`claude --append-system-prompt-file ${file ?? ''}`)).toBe('Use pnpm. Never push.');
    expect(await hints.hintFor('claude --model opus')).toBeNull();
  });

  it('reads no file outside its folder, nor one not named as it names them', async () => {
    const outside = path.join(userData, 'secret.md');
    await writeFile(outside, 'Secret');
    const hints = files();
    expect(await hints.hintFor(`claude --append-system-prompt-file ${outside}`)).toBeNull();
    expect(await hints.hintFor(`claude --append-system-prompt-file ${folder}/../secret.md`)).toBeNull();
    expect(await hints.hintFor(`claude --append-system-prompt-file ${folder}/${'0'.repeat(32)}.md`)).toBeNull();
  });
});
