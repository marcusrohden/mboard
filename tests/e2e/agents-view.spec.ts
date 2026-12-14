import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { expect, launchMboard, test } from './fixtures';

const execFileAsync = promisify(execFile);
const SESSION_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const SESSION_NAME = 'Throwaway e2e session';
const SESSION_LABEL = 'work';

test.use({ board: { tasks: [{ title: 'Write brief', status: 'To do', order: 1 }] } });

let configDir: string;
let child: ChildProcess;

test.beforeEach(async () => {
  configDir = await realpath(await mkdtemp(path.join(tmpdir(), 'mboard-e2e-claude-')));
  child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  const pid = child.pid ?? 0;
  const { stdout } = await execFileAsync('/bin/ps', ['-o', 'lstart=', '-p', String(pid)], {
    env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' },
  });
  const cwd = path.join(configDir, 'work');
  const slug = cwd.replace(/[^a-zA-Z0-9]/g, '-');
  await mkdir(path.join(configDir, 'sessions'), { recursive: true });
  await mkdir(path.join(configDir, 'projects', slug), { recursive: true });
  await writeFile(
    path.join(configDir, 'sessions', `${pid}.json`),
    JSON.stringify({
      pid,
      sessionId: SESSION_ID,
      cwd,
      name: SESSION_NAME,
      entrypoint: 'cli',
      status: 'busy',
      startedAt: Date.now(),
      procStart: stdout.trim().replace(/\s+/g, ' '),
    }),
  );
  await writeFile(
    path.join(configDir, 'projects', slug, `${SESSION_ID}.jsonl`),
    `${JSON.stringify({
      type: 'assistant',
      timestamp: new Date().toISOString(),
      message: { content: [{ type: 'tool_use', name: 'Bash', input: { description: 'Run the tests' } }] },
    })}\n`,
  );
});

test.afterEach(async () => {
  child.kill('SIGKILL');
  await rm(configDir, { recursive: true, force: true });
});

test('shows a running session, stops it after asking, and drops its card', async ({ userDataDir }) => {
  const app = await launchMboard(userDataDir, { MBOARD_CLAUDE_CONFIG_DIRS: configDir });
  try {
    const page = await app.firstWindow();
    await page.getByRole('button', { name: /^Agents/ }).click();
    await expect(page.getByRole('region', { name: 'Agents city' })).toBeVisible();
    await page
      .getByRole('list', { name: 'Agents in the city' })
      .getByRole('button', { name: `${SESSION_LABEL}, executing` })
      .press('Enter');
    await expect(page.getByRole('dialog', { name: SESSION_LABEL })).toBeVisible();
    await expect(page.getByRole('complementary', { name: `Chat with ${SESSION_LABEL}` })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('complementary', { name: `Chat with ${SESSION_LABEL}` })).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: SESSION_LABEL })).toBeHidden();

    await page.getByRole('button', { name: 'HQ' }).click();
    await expect(page.getByRole('region', { name: 'Agents HQ' })).toBeVisible();
    await page
      .getByRole('list', { name: 'Agents in the HQ' })
      .getByRole('button', { name: `${SESSION_LABEL}, executing` })
      .press('Enter');
    await expect(page.getByRole('dialog', { name: SESSION_LABEL })).toBeVisible();
    await expect(page.getByRole('complementary', { name: `Chat with ${SESSION_LABEL}` })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('complementary', { name: `Chat with ${SESSION_LABEL}` })).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: SESSION_LABEL })).toBeHidden();
    await page.getByRole('button', { name: 'Cards' }).click();

    const card = page.getByRole('article', { name: `${SESSION_LABEL}, Working` });
    await expect(card).toBeVisible();
    await expect(card.getByText('Run the tests')).toBeVisible();
    await expect(page.getByRole('searchbox', { name: 'Search tasks' })).toBeHidden();

    const exited = new Promise((resolve) => child.once('exit', resolve));
    await card.getByRole('button', { name: `Stop ${SESSION_LABEL}` }).click();
    await page
      .getByRole('alertdialog', { name: `Stop ${SESSION_LABEL}?` })
      .getByRole('button', { name: /^Stop/ })
      .click();
    await exited;
    await expect(page.getByRole('article', { name: new RegExp(`^${SESSION_LABEL},`) })).toBeHidden();

    await page.getByRole('button', { name: /^Agents/ }).click();
    await expect(page.getByRole('searchbox', { name: 'Search tasks' })).toBeVisible();
  } finally {
    await app.close();
  }
});
