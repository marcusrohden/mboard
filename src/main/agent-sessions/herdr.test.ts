import { chmod, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTemporaryFolder, removeTemporaryFolder } from '../test-support/temporary-folder';
import { createHerdrRunner, HerdrNotFoundError } from './herdr';

let home: string;

beforeEach(async () => {
  home = await createTemporaryFolder('mboard-herdr-');
});

afterEach(() => removeTemporaryFolder(home));

async function script(file: string, body: string): Promise<string> {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `#!/bin/sh\n${body}\n`);
  await chmod(file, 0o755);
  return file;
}

describe('createHerdrRunner', () => {
  it('runs the herdr found in a usual folder, with the arguments as given, and reads its JSON', async () => {
    await script(path.join(home, '.local', 'bin', 'herdr'), 'printf \'{"args":"%s|%s"}\' "$1" "$2"');
    const run = createHerdrRunner({ override: undefined, home, shell: '/bin/false' });
    await expect(run(['pane run', 'claude --resume x'])).resolves.toEqual({ args: 'pane run|claude --resume x' });
  });

  it('falls back to command -v in the login shell, with its input closed', async () => {
    const herdr = await script(path.join(home, 'elsewhere', 'herdr'), 'echo \'{"found":true}\'');
    const shell = await script(path.join(home, 'shell'), `read answer; echo "profile noise"; echo "${herdr}"`);
    const run = createHerdrRunner({ override: undefined, home, shell });
    await expect(run(['workspace', 'list'])).resolves.toEqual({ found: true });
  });

  it('says Herdr was not found, and looks again next time', async () => {
    const shell = await script(path.join(home, 'shell'), 'exit 1');
    const run = createHerdrRunner({ override: undefined, home, shell });
    await expect(run(['workspace', 'list'])).rejects.toBeInstanceOf(HerdrNotFoundError);

    await script(path.join(home, '.local', 'bin', 'herdr'), 'echo \'{"now":"found"}\'');
    await expect(run(['workspace', 'list'])).resolves.toEqual({ now: 'found' });
  });

  it('puts a failing command into plain words', async () => {
    const herdr = await script(path.join(home, 'herdr'), 'echo nope >&2; exit 1');
    const run = createHerdrRunner({ override: herdr, home, shell: '/bin/false' });
    await expect(run(['tab', 'focus', 'w1:t1'])).rejects.toThrow("Herdr didn't do what mboard asked");
  });
});
