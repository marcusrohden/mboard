import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { appendFile, chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { expect, launchMboard, test } from './fixtures';

const execFileAsync = promisify(execFile);
const SESSION_ID = 'bbbbbbbb-cccc-4ddd-8eee-ffffffffffff';

test.use({ board: { tasks: [{ title: 'Write brief', status: 'To do', order: 1 }] } });

/** The bottom of an idle Claude Code pane, its input box empty, as Herdr reads it. */
const IDLE_PANE = [
  '─'.repeat(60),
  '❯',
  '─'.repeat(60),
  '  Opus 5.5 | 9%',
  '  ⏵⏵ auto mode on (shift+tab to cycle)',
].join('\n');

let folder: string;
let child: ChildProcess;
let transcript: string;
let typedLog: string;
let herdr: string;

/**
 * A stand-in for Herdr: one pane running the session, idle, its input box on screen. `agent prompt` writes what it was given to a log and
 * appends it to the transcript as Claude Code records a paste, which is how Herdr types, so the drawer sees the
 * message arrive.
 */
function fakeHerdrScript(): string {
  const agent = {
    agent: 'claude',
    agent_session: { value: SESSION_ID },
    agent_status: 'idle',
    pane_id: 'w9:p1',
  };
  return `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
const agent = ${JSON.stringify(agent)};
if (args[0] === 'agent' && args[1] === 'list') console.log(JSON.stringify({ result: { agents: [agent] } }));
else if (args[0] === 'agent' && args[1] === 'get') console.log(JSON.stringify({ result: { agent } }));
else if (args[0] === 'agent' && args[1] === 'read') process.stdout.write(${JSON.stringify(IDLE_PANE)});
else if (args[0] === 'agent' && args[1] === 'prompt') {
  const [, , , text, ...extra] = args;
  if (extra.length > 0) {
    process.stderr.write('unknown option: ' + extra[0] + '\\n');
    process.exit(2);
  }
  fs.appendFileSync(${JSON.stringify(typedLog)}, JSON.stringify(args) + '\\n');
  fs.appendFileSync(${JSON.stringify(transcript)}, JSON.stringify({ type: 'user', uuid: 'typed-' + Date.now(), timestamp: new Date().toISOString(), message: { role: 'user', content: '<pasted_content id="p1">' + text + '</pasted_content>' } }) + '\\n');
} else console.log('{}');
`;
}

/**
 * A stand-in for Herdr whose pane waits at the step where Claude Code lists a call's answers to submit, as Claude Code
 * 2.1 shows it. `agent send-keys` writes the keys it was given to a log.
 */
function reviewingHerdrScript(screenText: string): string {
  const agent = {
    agent: 'claude',
    agent_session: { value: SESSION_ID },
    agent_status: 'blocked',
    pane_id: 'w9:p1',
  };
  return `#!${process.execPath}
const fs = require('node:fs');
const args = process.argv.slice(2);
const agent = ${JSON.stringify(agent)};
if (args[0] === 'agent' && args[1] === 'list') console.log(JSON.stringify({ result: { agents: [agent] } }));
else if (args[0] === 'agent' && args[1] === 'get') console.log(JSON.stringify({ result: { agent } }));
else if (args[0] === 'agent' && args[1] === 'read') process.stdout.write(${JSON.stringify(screenText)});
else if (args[0] === 'agent' && args[1] === 'send-keys') fs.appendFileSync(${JSON.stringify(typedLog)}, JSON.stringify(args) + '\\n');
else console.log('{}');
`;
}

test.beforeEach(async () => {
  folder = await realpath(await mkdtemp(path.join(tmpdir(), 'mboard-e2e-chat-')));
  child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  const pid = child.pid ?? 0;
  const { stdout } = await execFileAsync('/bin/ps', ['-o', 'lstart=', '-p', String(pid)], {
    env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' },
  });
  const cwd = path.join(folder, 'mboard');
  const projectFolder = path.join(folder, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'));
  await mkdir(path.join(folder, 'sessions'), { recursive: true });
  await mkdir(projectFolder, { recursive: true });
  transcript = path.join(projectFolder, `${SESSION_ID}.jsonl`);
  typedLog = path.join(folder, 'typed.log');
  herdr = path.join(folder, 'herdr');
  await writeFile(
    path.join(folder, 'sessions', `${pid}.json`),
    JSON.stringify({
      pid,
      sessionId: SESSION_ID,
      cwd,
      entrypoint: 'cli',
      status: 'idle',
      startedAt: Date.now(),
      procStart: stdout.trim().replace(/\s+/g, ' '),
    }),
  );
  await writeFile(
    transcript,
    [
      {
        type: 'user',
        uuid: 'u1',
        timestamp: new Date().toISOString(),
        message: { role: 'user', content: 'fix the build' },
      },
      {
        type: 'assistant',
        uuid: 'a1',
        timestamp: new Date().toISOString(),
        message: { model: 'claude-opus-5-5', content: [{ type: 'text', text: 'The build is fixed.' }] },
      },
    ]
      .map((entry) => JSON.stringify(entry))
      .join('\n') + '\n',
  );
  await writeFile(herdr, fakeHerdrScript());
  await chmod(herdr, 0o755);
});

test.afterEach(async () => {
  child.kill('SIGKILL');
  await rm(folder, { recursive: true, force: true });
});

test('chats with a session in Herdr from the Agents view', async ({ userDataDir }) => {
  const app = await launchMboard(userDataDir, { MBOARD_CLAUDE_CONFIG_DIRS: folder, MBOARD_HERDR_BIN: herdr });
  try {
    const page = await app.firstWindow();
    await page.getByRole('button', { name: /^Agents/ }).click();
    await page.getByRole('combobox', { name: 'Show agents as' }).selectOption('Cards');
    await page.getByRole('button', { name: 'Chat with mboard' }).click();

    const drawer = page.getByRole('complementary', { name: 'Chat with mboard' });
    await expect(drawer.getByText('The build is fixed.')).toBeVisible();
    await expect(drawer.locator('header').getByText('Idle')).toBeVisible();

    await drawer.getByRole('textbox', { name: 'Message' }).fill('--now run the tests');
    await drawer.getByRole('textbox', { name: 'Message' }).press('Enter');
    await expect(drawer.getByRole('log', { name: 'Conversation' }).getByText('--now run the tests')).toBeVisible();
    await expect(drawer.getByText('Sending…')).toBeHidden();
    const typed = (await readFile(typedLog, 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as string[]);
    expect(typed).toEqual([['agent', 'prompt', 'w9:p1', '--now run the tests']]);

    await page.keyboard.press('Escape');
    await expect(drawer).toBeVisible();
    await drawer.getByRole('button', { name: 'Close chat' }).click();
    await expect(drawer).toBeHidden();
    await expect(page.getByRole('button', { name: 'Chat with mboard' })).toBeFocused();
  } finally {
    await app.close();
  }
});

test('the reply box grows with what is typed, up to 30% of the drawer, then scrolls', async ({ userDataDir }) => {
  const earlier = Array.from({ length: 40 }, (_, index) => ({
    type: 'assistant',
    uuid: `earlier-${index}`,
    timestamp: new Date().toISOString(),
    message: { model: 'claude-opus-5-5', content: [{ type: 'text', text: `Earlier reply ${index + 1}.` }] },
  }));
  const last = {
    type: 'assistant',
    uuid: 'last',
    timestamp: new Date().toISOString(),
    message: { model: 'claude-opus-5-5', content: [{ type: 'text', text: 'The last reply.' }] },
  };
  await appendFile(transcript, [...earlier, last].map((entry) => JSON.stringify(entry)).join('\n') + '\n');
  const app = await launchMboard(userDataDir, { MBOARD_CLAUDE_CONFIG_DIRS: folder, MBOARD_HERDR_BIN: herdr });
  try {
    const page = await app.firstWindow();
    await page.getByRole('button', { name: /^Agents/ }).click();
    await page.getByRole('combobox', { name: 'Show agents as' }).selectOption('Cards');
    await page.getByRole('button', { name: 'Chat with mboard' }).click();

    const drawer = page.getByRole('complementary', { name: 'Chat with mboard' });
    const box = drawer.getByRole('textbox', { name: 'Message' });
    const lastReply = drawer.getByText('The last reply.');
    await expect(box).toBeEditable();
    await expect(lastReply).toBeInViewport();
    const cap = ((await drawer.boundingBox())?.height ?? 0) * 0.3;
    const measure = async () => ({
      height: (await box.boundingBox())?.height ?? 0,
      scrolls: await box.evaluate(
        (element: { scrollHeight: number; clientHeight: number }) => element.scrollHeight > element.clientHeight,
      ),
    });
    const empty = await measure();
    expect(empty.scrolls).toBe(false);

    await box.fill('line 1\nline 2');
    expect((await measure()).height).toBe(empty.height);

    await box.fill(Array.from({ length: 6 }, (_, line) => `line ${line + 1}`).join('\n'));
    const six = await measure();
    expect(six.height).toBeGreaterThan(empty.height);
    expect(six.scrolls).toBe(false);

    await box.fill(Array.from({ length: 80 }, (_, line) => `line ${line + 1}`).join('\n'));
    const long = await measure();
    expect(long.height).toBeGreaterThan(six.height);
    expect(long.height).toBeLessThanOrEqual(Math.ceil(cap));
    expect(long.scrolls).toBe(true);
    await expect(lastReply).toBeInViewport({ timeout: 500 });

    await box.fill(`https://example.com/${'a'.repeat(300)}`);
    const drawerBox = await drawer.boundingBox();
    const sendBox = await drawer.getByRole('button', { name: 'Send' }).boundingBox();
    expect((sendBox?.x ?? 0) + (sendBox?.width ?? 0)).toBeLessThanOrEqual(
      (drawerBox?.x ?? 0) + (drawerBox?.width ?? 0),
    );
    expect((await measure()).height).toBeGreaterThan(empty.height);

    await box.fill('');
    expect((await measure()).height).toBe(empty.height);
    await expect(lastReply).toBeInViewport({ timeout: 500 });
  } finally {
    await app.close();
  }
});

test('submits the answers to several questions from a card, not the terminal', async ({ userDataDir }) => {
  const ask = {
    type: 'assistant',
    uuid: 'a-ask',
    timestamp: new Date().toISOString(),
    message: {
      model: 'claude-opus-5-5',
      stop_reason: 'tool_use',
      content: [
        {
          type: 'tool_use',
          id: 'toolu_two',
          name: 'AskUserQuestion',
          input: {
            questions: [
              {
                header: 'Colour',
                question: 'Which colour do you prefer?',
                multiSelect: false,
                options: [{ label: 'Red' }, { label: 'Blue' }],
              },
              {
                header: 'Size',
                question: 'Which size do you prefer?',
                multiSelect: false,
                options: [{ label: 'Small' }, { label: 'Large' }],
              },
            ],
          },
        },
      ],
    },
  };
  await appendFile(transcript, JSON.stringify(ask) + '\n');
  const review = [
    '  Ask  Colour ✔   Size ✔   Submit',
    '',
    '  Colour:  Red',
    '  Size:    Large',
    '',
    '  ❯ 1. Submit answers',
    '    2. Cancel',
    '',
    '  ↑/↓ to navigate · ←/→ to switch · enter to select · esc to cancel',
  ].join('\n');
  await writeFile(herdr, reviewingHerdrScript(review));
  const app = await launchMboard(userDataDir, { MBOARD_CLAUDE_CONFIG_DIRS: folder, MBOARD_HERDR_BIN: herdr });
  try {
    const page = await app.firstWindow();
    await page.getByRole('button', { name: /^Agents/ }).click();
    await page.getByRole('combobox', { name: 'Show agents as' }).selectOption('Cards');
    await page.getByRole('button', { name: 'Chat with mboard' }).click();

    const drawer = page.getByRole('complementary', { name: 'Chat with mboard' });
    const card = drawer.getByRole('region', { name: 'Submit your answers?' });
    await expect(card).toBeVisible();
    await expect(card.getByText('Which colour do you prefer?')).toBeVisible();
    await expect(card.getByText('Large')).toBeVisible();
    await card.getByRole('button', { name: 'Submit answers' }).click();
    await expect
      .poll(async () =>
        (await readFile(typedLog, 'utf8').catch(() => ''))
          .trim()
          .split('\n')
          .filter((entry) => entry !== '')
          .map((entry) => JSON.parse(entry) as string[]),
      )
      .toEqual([['agent', 'send-keys', 'w9:p1', '1']]);
  } finally {
    await app.close();
  }
});
