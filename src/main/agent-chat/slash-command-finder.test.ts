import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SlashCommandFinder } from './slash-command-finder';

let top: string;

async function put(file: string, content: string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, content);
}

beforeEach(async () => {
  top = await mkdtemp(path.join(os.tmpdir(), 'mboard-slash-'));
});

afterEach(() => rm(top, { recursive: true, force: true }));

describe('SlashCommandFinder', () => {
  it('lists the project’s, the person’s and enabled plugins’ skills and commands, the project’s winning', async () => {
    const config = path.join(top, 'claude');
    const project = path.join(top, 'proj');
    const plugin = path.join(config, 'plugins', 'cache', 'm', 'grill', '1.0.0');
    const offPlugin = path.join(config, 'plugins', 'cache', 'm', 'off', '1.0.0');
    await put(path.join(project, '.claude', 'skills', 'review', 'SKILL.md'), '---\ndescription: project review\n---');
    await put(path.join(config, 'skills', 'review', 'SKILL.md'), '---\ndescription: own review\n---');
    await put(path.join(config, 'skills', 'hidden', 'SKILL.md'), '---\nuser-invocable: false\n---');
    await put(path.join(config, 'commands', 'intake.md'), '---\nargument-hint: <ticket>\n---\nWrite up a ticket');
    await put(path.join(config, 'commands', 'speckit', 'plan.md'), 'Plan a feature');
    await put(path.join(plugin, 'skills', 'grilling', 'SKILL.md'), 'Grill me');
    await put(path.join(offPlugin, 'skills', 'nope', 'SKILL.md'), 'Not enabled');
    await put(
      path.join(config, 'settings.json'),
      JSON.stringify({ enabledPlugins: { 'grill@m': true, 'off@m': false } }),
    );
    await put(
      path.join(config, 'plugins', 'installed_plugins.json'),
      JSON.stringify({
        plugins: {
          'grill@m': [{ scope: 'user', installPath: plugin }],
          'off@m': [{ scope: 'user', installPath: offPlugin }],
        },
      }),
    );

    const commands = await new SlashCommandFinder().list({ configDir: config, folders: [project] });
    expect(commands.map(({ name, description }) => [name, description])).toEqual([
      ['grill:grilling', 'Grill me'],
      ['intake', 'Write up a ticket'],
      ['review', 'project review'],
      ['speckit:plan', 'Plan a feature'],
    ]);
    expect(commands.find(({ name }) => name === 'intake')?.argumentHint).toBe('<ticket>');
  });

  it('takes a plugin installed for a project only in that project, and reads again after 30 seconds', async () => {
    const config = path.join(top, 'claude');
    const plugin = path.join(top, 'plugin');
    await put(path.join(plugin, 'commands', 'deploy.md'), 'Deploy');
    await put(path.join(config, 'settings.json'), JSON.stringify({ enabledPlugins: { 'ship@m': true } }));
    await put(
      path.join(config, 'plugins', 'installed_plugins.json'),
      JSON.stringify({ plugins: { 'ship@m': [{ scope: 'project', projectPath: '/work/app', installPath: plugin }] } }),
    );
    let now = 0;
    const finder = new SlashCommandFinder(() => now);
    expect(await finder.list({ configDir: config, folders: ['/elsewhere'] })).toEqual([]);
    expect((await finder.list({ configDir: config, folders: ['/work/app/src'] })).map(({ name }) => name)).toEqual([
      'ship:deploy',
    ]);

    await put(path.join(config, 'commands', 'later.md'), 'Later');
    expect(await finder.list({ configDir: config, folders: ['/work/app/src'] })).toHaveLength(1);
    now += 30_000;
    expect(await finder.list({ configDir: config, folders: ['/work/app/src'] })).toHaveLength(2);
  });

  it('reads only regular files and only their start, and never follows a linked command folder', async () => {
    const config = path.join(top, 'claude');
    const project = path.join(top, 'proj');
    const commands = path.join(project, '.claude', 'commands');
    await put(path.join(commands, 'big.md'), `---\ndescription: big\n---\n${'x'.repeat(5 * 1024 * 1024)}`);
    await symlink('/dev/zero', path.join(commands, 'zero.md'));
    await symlink('/dev/null', path.join(commands, 'null.md'));
    await put(path.join(top, 'elsewhere', 'stolen.md'), 'Should not be listed');
    await symlink(path.join(top, 'elsewhere'), path.join(commands, 'linked'));
    await put(path.join(config, 'settings.json'), '{ not json');

    const listed = await new SlashCommandFinder().list({ configDir: config, folders: [project] });
    expect(listed.map(({ name, description }) => [name, description])).toEqual([['big', 'big']]);
  });

  it('stops at a bounded number of files however many there are', async () => {
    const config = path.join(top, 'claude');
    await Promise.all(
      Array.from({ length: 30 }, (_, folder) =>
        Promise.all(
          Array.from({ length: 50 }, (_, file) => put(path.join(config, 'commands', `f${folder}`, `c${file}.md`), 'x')),
        ),
      ),
    );
    const listed = await new SlashCommandFinder().list({ configDir: config, folders: [] });
    expect(listed.length).toBeLessThanOrEqual(500);
    expect(listed.length).toBeGreaterThan(0);
  });

  it('lists nothing for folders that don’t exist', async () => {
    expect(await new SlashCommandFinder().list({ configDir: path.join(top, 'none'), folders: [top] })).toEqual([]);
  });
});
