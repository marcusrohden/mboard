import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, launchMboard, test } from './fixtures';

test.use({ board: { tasks: [{ title: 'Write brief', status: 'To do', order: 1 }] } });

let folder: string;
let configDir: string;
let project: string;
let herdrLog: string;
let herdr: string;

/**
 * A stand-in for Herdr that opens a workspace, says Claude is asking something before it starts, reports it ready when
 * waited on, and logs every command it is given.
 */
function fakeHerdrScript(): string {
  return `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(herdrLog)}, JSON.stringify(args) + '\\n');
if (args[0] === 'workspace' && args[1] === 'create') {
  console.log(JSON.stringify({ result: { workspace: { workspace_id: 'w7' }, tab: { tab_id: 'w7:t1', workspace_id: 'w7' }, root_pane: { pane_id: 'w7:p1' } } }));
} else if (args[0] === 'agent' && args[1] === 'start') {
  process.stderr.write(JSON.stringify({ error: { code: 'agent_not_ready' } }));
  process.exit(1);
} else console.log('{}');
`;
}

test.beforeEach(async () => {
  folder = await realpath(await mkdtemp(path.join(tmpdir(), 'mboard-e2e-new-agent-')));
  configDir = path.join(folder, '.claude-work');
  project = path.join(folder, 'My App');
  herdrLog = path.join(folder, 'herdr.log');
  herdr = path.join(folder, 'herdr');
  await mkdir(path.join(configDir, 'sessions'), { recursive: true });
  await mkdir(project);
  await writeFile(herdr, fakeHerdrScript());
  await chmod(herdr, 0o755);
});

test.afterEach(async () => {
  await rm(folder, { recursive: true, force: true });
});

test('starts an agent in a chosen folder under the profile’s Claude config, and sends its first message once Claude is ready', async ({
  userDataDir,
}) => {
  const app = await launchMboard(userDataDir, { MBOARD_CLAUDE_CONFIG_DIRS: configDir, MBOARD_HERDR_BIN: herdr });
  try {
    await app.evaluate(({ dialog }, picked) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [picked] })) as typeof dialog.showOpenDialog;
    }, project);
    const page = await app.firstWindow();
    await page.getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('tab', { name: /^Agent/ }).click();
    const claudeConfig = page
      .getByRole('region', { name: 'New agents' })
      .getByRole('combobox', { name: 'Claude config' });
    await claudeConfig.selectOption(configDir);
    await expect(claudeConfig).toHaveValue(configDir);
    await page.keyboard.press('Escape');
    await page.getByRole('button', { name: /^Agents/ }).click();
    await page.getByRole('button', { name: 'New agent' }).click();
    const dialog = page.getByRole('dialog', { name: 'New agent' });
    const dialogBox = await dialog.boundingBox();
    const startBox = await dialog.getByRole('button', { name: /^Start/ }).boundingBox();
    expect(startBox!.x + startBox!.width).toBeLessThanOrEqual(dialogBox!.x + dialogBox!.width);
    await dialog.getByRole('button', { name: 'Choose folder…' }).click();
    await expect(dialog.getByText(project)).toBeVisible();
    await dialog.getByRole('textbox', { name: 'First message' }).fill('Fix the build');
    await expect(dialog.getByRole('textbox', { name: 'First message' })).toHaveValue('Fix the build');
    await dialog.getByRole('button', { name: /^Start/ }).click();

    await expect(page.getByText(/Claude is asking something in Herdr before it starts/)).toBeVisible();
    await expect(page.getByText('mboard sent your first message to the new agent in My App.')).toBeVisible();
    const commands = (await readFile(herdrLog, 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as string[]);
    expect(commands[0]).toEqual([
      'workspace',
      'create',
      '--cwd',
      project,
      '--label',
      'My App',
      '--no-focus',
      '--env',
      `CLAUDE_CONFIG_DIR=${configDir}`,
    ]);
    expect(commands).toContainEqual(['workspace', 'focus', 'w7']);
    expect(commands.at(-1)).toEqual(['agent', 'prompt', 'w7:p1', 'Fix the build']);
  } finally {
    await app.close();
  }
});
