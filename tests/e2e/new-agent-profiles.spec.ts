import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, launchMboard, test } from './fixtures';

test.use({ board: { tasks: [{ title: 'Write brief', status: 'To do', order: 1 }] } });

let folder: string;
let april9Board: string;
let april9Config: string;
let personalConfig: string;
let bsaFolder: string;
let shopFolder: string;
let herdrLog: string;
let herdr: string;

/** A stand-in for Herdr that opens a workspace, starts Claude, takes the first message, and logs every command. */
function fakeHerdrScript(): string {
  return `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(herdrLog)}, JSON.stringify(args) + '\\n');
if (args[0] === 'workspace' && args[1] === 'create') {
  console.log(JSON.stringify({ result: { workspace: { workspace_id: 'w7' }, tab: { tab_id: 'w7:t1', workspace_id: 'w7' }, root_pane: { pane_id: 'w7:p1' } } }));
} else console.log('{}');
`;
}

function taskFile(title: string, project: string): string {
  return [
    '---',
    `title: "${title}"`,
    'status: To do',
    'created: 2026-11-16T09:30:00',
    'updated: 2026-11-16T09:30:00',
    `project: ${project}`,
    '---',
    '',
  ].join('\n');
}

/** The commands the stand-in Herdr was given, none before it first runs. */
async function herdrCommands(): Promise<string[][]> {
  const log = await readFile(herdrLog, 'utf8').catch(() => '');
  if (log === '') return [];
  return log
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as string[]);
}

/**
 * Seeds two profiles: April9, whose board holds BSA, with a kept folder, and Shop, without one; and Personal, the
 * active one, on the fixture's board, which gets an mboard task. Each runs under its own Claude config.
 */
async function seedProfiles(userDataDir: string): Promise<void> {
  const { boardPath: personalBoard } = JSON.parse(await readFile(path.join(userDataDir, 'settings.json'), 'utf8')) as {
    boardPath: string;
  };
  await writeFile(path.join(personalBoard, 'tasks', 'Ship board.md'), taskFile('Ship board', 'mboard'));
  await mkdir(path.join(april9Board, 'tasks', 'BSA'), { recursive: true });
  await mkdir(path.join(april9Board, 'archive'), { recursive: true });
  await writeFile(path.join(april9Board, 'tasks', 'BSA', 'Fix login.md'), taskFile('Fix login', 'BSA'));
  await writeFile(path.join(april9Board, 'tasks', 'Launch shop.md'), taskFile('Launch shop', 'Shop'));
  const agentStart = (claudeConfigDir: string, projects: Record<string, { folder: string }>) => ({
    folder: null,
    claudeConfigDir,
    projects,
  });
  const library = {
    profiles: [
      {
        id: 'april9',
        name: 'April9',
        boardPath: april9Board,
        agentStart: agentStart(april9Config, { BSA: { folder: bsaFolder } }),
      },
      { id: 'personal', name: 'Personal', boardPath: personalBoard, agentStart: agentStart(personalConfig, {}) },
    ],
    activeId: 'personal',
  };
  await writeFile(path.join(userDataDir, 'profiles.json'), JSON.stringify(library, null, 2));
}

test.beforeEach(async () => {
  folder = await realpath(await mkdtemp(path.join(tmpdir(), 'mboard-e2e-new-agent-profiles-')));
  april9Board = path.join(folder, 'April9 board');
  april9Config = path.join(folder, '.claude-april9');
  personalConfig = path.join(folder, '.claude-personal');
  bsaFolder = path.join(folder, 'BSA');
  shopFolder = path.join(folder, 'Shop');
  herdrLog = path.join(folder, 'herdr.log');
  herdr = path.join(folder, 'herdr');
  for (const each of [april9Config, personalConfig]) await mkdir(path.join(each, 'sessions'), { recursive: true });
  for (const each of [bsaFolder, shopFolder]) await mkdir(each);
  await writeFile(herdr, fakeHerdrScript());
  await chmod(herdr, 0o755);
});

test.afterEach(async () => {
  await rm(folder, { recursive: true, force: true });
});

test('lists every profile’s projects under its name, and starts one of another profile’s under that profile’s Claude config', async ({
  userDataDir,
}) => {
  await seedProfiles(userDataDir);
  const app = await launchMboard(userDataDir, {
    MBOARD_CLAUDE_CONFIG_DIRS: `${april9Config}:${personalConfig}`,
    MBOARD_HERDR_BIN: herdr,
  });
  try {
    await app.evaluate(({ dialog }, picked) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [picked] })) as typeof dialog.showOpenDialog;
    }, shopFolder);
    const page = await app.firstWindow();
    await page.getByRole('button', { name: /^Agents/ }).click();
    await page.getByRole('button', { name: 'New agent' }).click();
    const dialog = page.getByRole('dialog', { name: 'New agent' });
    const project = dialog.getByRole('combobox', { name: 'Project' });

    await expect(project.locator('optgroup')).toHaveCount(2);
    const groups = project.locator('optgroup');
    expect([await groups.nth(0).getAttribute('label'), await groups.nth(1).getAttribute('label')]).toEqual([
      'April9',
      'Personal',
    ]);
    expect(await groups.nth(0).locator('option').allTextContents()).toEqual(['BSA', 'Shop']);
    expect(await groups.nth(1).locator('option').allTextContents()).toEqual(['mboard']);
    await expect(dialog.getByText(personalConfig, { exact: true })).toBeVisible();

    await project.selectOption({ label: 'Shop' });
    await expect(dialog.getByText('Shop has no folder yet. Choose it once, and mboard keeps it.')).toBeVisible();
    await dialog.getByRole('button', { name: 'Choose folder…' }).click();
    await expect(dialog.getByText(shopFolder)).toBeVisible();
    const saved = JSON.parse(await readFile(path.join(userDataDir, 'profiles.json'), 'utf8')) as {
      profiles: { id: string; agentStart: { projects: Record<string, { folder: string }> } }[];
    };
    expect(saved.profiles.find((each) => each.id === 'april9')?.agentStart.projects['Shop']).toEqual({
      folder: shopFolder,
    });
    expect(saved.profiles.find((each) => each.id === 'personal')?.agentStart.projects).toEqual({});

    await project.selectOption({ label: 'BSA' });
    await expect(dialog.getByText(bsaFolder)).toBeVisible();
    await expect(dialog.getByText(`${april9Config} (April9)`)).toBeVisible();
    await dialog.getByRole('textbox', { name: 'First message' }).fill('Fix the login');
    await dialog.getByRole('button', { name: /^Start/ }).click();

    await expect.poll(async () => (await herdrCommands()).some((command) => command[1] === 'prompt')).toBe(true);
    const commands = await herdrCommands();
    expect(commands[0]).toEqual([
      'workspace',
      'create',
      '--cwd',
      bsaFolder,
      '--label',
      'BSA',
      '--no-focus',
      '--env',
      `CLAUDE_CONFIG_DIR=${april9Config}`,
    ]);
    expect(commands).toContainEqual(['agent', 'prompt', 'w7:p1', 'Fix the login']);
  } finally {
    await app.close();
  }
});
