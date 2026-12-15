import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { claudeEnvironment } from './claude-runner';

let folder: string;

beforeEach(async () => {
  folder = await mkdtemp(path.join(os.tmpdir(), 'mboard-claude-runner-'));
});

afterEach(async () => {
  await rm(folder, { recursive: true, force: true });
});

describe('claudeEnvironment', () => {
  it('names the config folder, or leaves out one mboard was launched with, so it never picks the account', async () => {
    const base = { PATH: '/usr/bin', CLAUDE_CONFIG_DIR: '/Users/me/.claude-april9', HOME: '/Users/me' };
    const named = await claudeEnvironment('/opt/homebrew/bin/claude', '/Users/me/.claude-personal', base);
    expect(named['CLAUDE_CONFIG_DIR']).toBe('/Users/me/.claude-personal');
    const unnamed = await claudeEnvironment('/opt/homebrew/bin/claude', null, base);
    expect('CLAUDE_CONFIG_DIR' in unnamed).toBe(false);
    expect(unnamed['HOME']).toBe('/Users/me');
  });

  it('puts the folders of claude and of the file it links to first on PATH, for an npm install’s node', async () => {
    const real = path.join(folder, 'lib', 'cli.js');
    const bin = path.join(folder, 'bin', 'claude');
    await import('node:fs/promises').then(({ mkdir }) =>
      Promise.all([mkdir(path.dirname(real), { recursive: true }), mkdir(path.dirname(bin), { recursive: true })]),
    );
    await writeFile(real, '');
    await symlink(real, bin);
    const env = await claudeEnvironment(bin, null, { PATH: '/usr/bin' });
    const realFolder = path.dirname(await import('node:fs/promises').then(({ realpath }) => realpath(real)));
    expect(env['PATH']).toBe(`${path.dirname(bin)}:${realFolder}:/usr/bin`);
  });
});
