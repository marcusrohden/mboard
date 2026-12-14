import { execFile } from 'node:child_process';
import { chmod, lstat, mkdir, readFile, readdir, stat, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { QUESTION_HOOK_MARKER, questionHookCommand } from '../../domain';
import { createTemporaryFolder, removeTemporaryFolder } from '../test-support/temporary-folder';
import { QuestionHookSettings } from './question-hook-settings';

const run = promisify(execFile);

let home: string;

beforeEach(async () => {
  home = await createTemporaryFolder('mboard hook’s ');
});

afterEach(() => removeTemporaryFolder(home));

/**
 * Runs the hook's command as Claude Code would, with `input` on stdin, and gives what it printed.
 *
 * @throws Error when the command exits before reading all of `input`, as Claude Code would then fail to write it.
 */
async function runHook(command: string, input: string): Promise<{ stdout: string; stderr: string }> {
  const child = run('/bin/sh', ['-c', command]);
  const written = new Promise<void>((resolve, reject) => {
    child.child.stdin?.on('error', reject);
    child.child.stdin?.end(input, resolve);
  });
  const [{ stdout, stderr }] = await Promise.all([child, written]);
  return { stdout, stderr };
}

describe('questionHookCommand', () => {
  it('copies what Claude Code sends to a new private file in the inbox, printing nothing', async () => {
    const inbox = path.join(home, "mboard's asked questions");
    const command = questionHookCommand(inbox);
    expect(command).toContain(QUESTION_HOOK_MARKER);

    const silent = { stdout: '', stderr: '' };
    expect(await runHook(command, '{"tool_name":"AskUserQuestion"}')).toEqual(silent);
    expect(await runHook(command, '{"tool_name":"AskUserQuestion","n":2}')).toEqual(silent);

    const files = await readdir(inbox);
    expect(files).toHaveLength(2);
    for (const file of files) {
      expect(file).toMatch(/^q\./);
      expect((await stat(path.join(inbox, file))).mode & 0o077).toBe(0);
    }
    const saved = await Promise.all(files.map((file) => readFile(path.join(inbox, file), 'utf8')));
    expect(saved.sort()).toEqual(['{"tool_name":"AskUserQuestion","n":2}', '{"tool_name":"AskUserQuestion"}']);
  });

  it('quotes a folder name holding shell characters, saving into exactly that folder', async () => {
    const inbox = path.join(home, 'a "$HOME" `id` $(id) \\ folder');
    expect(await runHook(questionHookCommand(inbox), '{"tool_name":"AskUserQuestion"}')).toEqual({
      stdout: '',
      stderr: '',
    });
    expect(await readdir(inbox)).toHaveLength(1);
  });

  it('reads all of a large question even when it can’t save it, so Claude Code never blocks writing it', async () => {
    const large = `{"tool_name":"AskUserQuestion","pad":"${'x'.repeat(2 * 1024 * 1024)}"}`;
    expect(await runHook(questionHookCommand('/dev/null/inbox'), large)).toEqual({ stdout: '', stderr: '' });
  });

  it('succeeds, printing nothing, even when it can’t make its folder or a file in it', async () => {
    const locked = path.join(home, 'locked');
    await mkdir(locked, { mode: 0o500 });
    try {
      for (const inbox of ['/dev/null/inbox', locked]) {
        expect(await runHook(questionHookCommand(inbox), '{"tool_name":"AskUserQuestion"}')).toEqual({
          stdout: '',
          stderr: '',
        });
      }
      expect(await readdir(locked)).toEqual([]);
    } finally {
      await chmod(locked, 0o700);
    }
  });
});

describe('QuestionHookSettings', () => {
  const inbox = () => path.join(home, 'inbox');
  const profile = async (name: string): Promise<string> => {
    const dir = path.join(home, name);
    await mkdir(dir, { recursive: true });
    return dir;
  };
  const readJson = async (file: string): Promise<Record<string, unknown>> => JSON.parse(await readFile(file, 'utf8'));

  it('adds the hook to each profile’s settings once, keeping what was there, and then reads as on', async () => {
    const main = await profile('.claude');
    const work = await profile('.claude-work');
    await writeFile(path.join(main, 'settings.json'), JSON.stringify({ model: 'opus', hooks: { SessionStart: [] } }));
    const settings = new QuestionHookSettings({ configDirs: async () => [main, work], inbox: inbox() });
    expect(await settings.status(main)).toBe('off');

    const setup = await settings.setUp();

    expect(setup).toEqual({
      added: [path.join(main, 'settings.json'), path.join(work, 'settings.json')],
      failed: [],
    });
    const written = await readJson(path.join(main, 'settings.json'));
    expect(written['model']).toBe('opus');
    expect(written['hooks']).toMatchObject({
      SessionStart: [],
      PreToolUse: [{ matcher: 'AskUserQuestion', hooks: [{ type: 'command', command: questionHookCommand(inbox()) }] }],
    });
    expect(await settings.status(main)).toBe('on');
    expect(await settings.status(work)).toBe('on');
    expect(await settings.setUp()).toEqual({ added: [], failed: [] });
  });

  it('changes a shared settings file once, where its links point, leaving the links in place', async () => {
    const main = await profile('.claude');
    const work = await profile('.claude-work');
    await writeFile(path.join(main, 'settings.json'), '{}');
    await symlink(path.join(main, 'settings.json'), path.join(work, 'settings.json'));
    const settings = new QuestionHookSettings({ configDirs: async () => [main, work], inbox: inbox() });

    expect((await settings.setUp()).added).toEqual([path.join(main, 'settings.json')]);

    expect((await stat(path.join(work, 'settings.json'))).isFile()).toBe(true);
    expect(await settings.status(work)).toBe('on');
    const link = await readdir(work, { withFileTypes: true });
    expect(link.find((entry) => entry.name === 'settings.json')?.isSymbolicLink()).toBe(true);
  });

  it('keeps a private settings file private, and takes an empty one as no settings yet', async () => {
    const main = await profile('.claude');
    const empty = await profile('.claude-empty');
    await writeFile(path.join(main, 'settings.json'), '{"env":{"KEY":"secret"}}', { mode: 0o600 });
    await writeFile(path.join(empty, 'settings.json'), '');
    const settings = new QuestionHookSettings({ configDirs: async () => [main, empty], inbox: inbox() });

    expect((await settings.setUp()).failed).toEqual([]);

    expect((await stat(path.join(main, 'settings.json'))).mode & 0o777).toBe(0o600);
    expect((await readJson(path.join(main, 'settings.json')))['env']).toEqual({ KEY: 'secret' });
    expect(await settings.status(empty)).toBe('on');
  });

  it('leaves a link to a settings file that isn’t there as a link, and says why', async () => {
    const linked = await profile('.claude');
    await symlink(path.join(home, 'dotfiles', 'settings.json'), path.join(linked, 'settings.json'));
    const settings = new QuestionHookSettings({ configDirs: async () => [linked], inbox: inbox() });

    expect(await settings.setUp()).toEqual({
      added: [],
      failed: [{ file: path.join(linked, 'settings.json'), reason: 'It is a link to a file that isn’t there.' }],
    });

    expect((await lstat(path.join(linked, 'settings.json'))).isSymbolicLink()).toBe(true);
    expect(await settings.status(linked)).toBe('unreadable');
  });

  it('leaves settings it can’t understand as they are, and says why', async () => {
    const broken = await profile('.claude');
    const odd = await profile('.claude-odd');
    await writeFile(path.join(broken, 'settings.json'), '{ "model": ');
    await writeFile(path.join(odd, 'settings.json'), '{"hooks": []}');
    const settings = new QuestionHookSettings({ configDirs: async () => [broken, odd], inbox: inbox() });

    const setup = await settings.setUp();

    expect(setup.added).toEqual([]);
    expect(setup.failed).toEqual([
      { file: path.join(broken, 'settings.json'), reason: 'It isn’t valid JSON.' },
      { file: path.join(odd, 'settings.json'), reason: 'Its "hooks" setting isn’t an object.' },
    ]);
    expect(await readFile(path.join(broken, 'settings.json'), 'utf8')).toBe('{ "model": ');
    expect(await readFile(path.join(odd, 'settings.json'), 'utf8')).toBe('{"hooks": []}');
    expect(await settings.status(broken)).toBe('unreadable');
    expect(await settings.status(odd)).toBe('unreadable');
  });
});
