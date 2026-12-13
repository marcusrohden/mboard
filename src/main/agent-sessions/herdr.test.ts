import { chmod, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTemporaryFolder, removeTemporaryFolder } from '../test-support/temporary-folder';
import { createHerdrRunner, HERDR_TIMED_OUT, HerdrCommandError, HerdrNotFoundError } from './herdr';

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

  it('says Herdr was not found, and looks again only after a minute', async () => {
    const lookups = path.join(home, 'lookups');
    const shell = await script(path.join(home, 'shell'), `echo x >> "${lookups}"; exit 1`);
    let elapsed = 0;
    const run = createHerdrRunner({ override: undefined, home, shell, elapsed: () => elapsed });
    await expect(run(['workspace', 'list'])).rejects.toBeInstanceOf(HerdrNotFoundError);

    await script(path.join(home, '.local', 'bin', 'herdr'), 'echo \'{"now":"found"}\'');
    await expect(run(['workspace', 'list'])).rejects.toBeInstanceOf(HerdrNotFoundError);
    elapsed += 60_001;
    await expect(run(['workspace', 'list'])).resolves.toEqual({ now: 'found' });
  });

  it('puts a failing command into plain words', async () => {
    const herdr = await script(path.join(home, 'herdr'), 'echo nope >&2; exit 1');
    const run = createHerdrRunner({ override: herdr, home, shell: '/bin/false' });
    await expect(run(['tab', 'focus', 'w1:t1'])).rejects.toThrow("Herdr didn't do what mboard asked");
  });

  it('keeps the code Herdr gives, and logs neither the arguments nor the output', async () => {
    const herdr = await script(
      path.join(home, 'herdr'),
      'echo "secret output" >&2; echo \'{"error":{"code":"agent_blocked"}}\' >&2; exit 1',
    );
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const run = createHerdrRunner({ override: herdr, home, shell: '/bin/false' });
    await expect(run(['agent', 'prompt', 'w1:p1', '--', 'my secret message'])).rejects.toMatchObject({ code: null });

    const json = await script(path.join(home, 'herdr-json'), 'echo \'{"error":{"code":"agent_blocked"}}\' >&2; exit 1');
    const runJson = createHerdrRunner({ override: json, home, shell: '/bin/false' });
    await expect(runJson(['agent', 'prompt', 'w1:p1', '--', 'my secret message'])).rejects.toMatchObject({
      code: 'agent_blocked',
    });
    await expect(runJson(['agent', 'prompt', 'w1:p1', '--', 'nul \u0000 secret'])).rejects.toBeInstanceOf(
      HerdrCommandError,
    );
    const output = logged.mock.calls.flat().map(String).join('\n');
    expect(output).not.toContain('secret');
    expect(output).toContain('herdr agent prompt failed');
    logged.mockRestore();
  });

  it('lets one command wait longer than the usual timeout', async () => {
    const herdr = await script(path.join(home, 'herdr'), 'sleep 0.4; echo \'{"ok":true}\'');
    const run = createHerdrRunner({ override: herdr, home, shell: '/bin/false', timeoutMs: 200 });
    await expect(run(['agent', 'start'], { timeoutMs: 3000 })).resolves.toEqual({ ok: true });
  });

  it('says when Herdr didn’t answer in time', async () => {
    const herdr = await script(path.join(home, 'herdr'), 'sleep 10');
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const run = createHerdrRunner({ override: herdr, home, shell: '/bin/false', timeoutMs: 200 });
    await expect(run(['agent', 'list'])).rejects.toMatchObject({ code: HERDR_TIMED_OUT });
    logged.mockRestore();
  });
});
