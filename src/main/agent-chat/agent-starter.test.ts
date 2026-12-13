import { describe, expect, it } from 'vitest';
import { HerdrCommandError } from '../agent-sessions/herdr';
import { AgentStartMessage, AgentStarter, type AgentStarterOptions } from './agent-starter';

const HOME = '/Users/me';
const FOLDER = '/Users/me/Projects/My App';
const PERSONAL = '/Users/me/.claude-personal';
const DEFAULT = '/Users/me/.claude';
const SESSION = '11111111-2222-3333-4444-555555555555';

/** A Herdr that opens tab `w1:t9` with pane `w1:p9`, records every command, and answers as told. */
function fakeHerdr({
  startFails,
  sessionAfter = 2,
  promptFails,
  waitFails,
}: { startFails?: string | null; sessionAfter?: number; promptFails?: string | null; waitFails?: string | null } = {}) {
  const commands: string[][] = [];
  let gets = 0;
  let resolveWait: (() => void) | null = null;
  const run = async (args: readonly string[]): Promise<unknown> => {
    commands.push([...args]);
    const [group, verb] = args;
    if (group === 'tab' && verb === 'create') {
      return { result: { root_pane: { pane_id: 'w1:p9' }, tab: { tab_id: 'w1:t9', workspace_id: 'w1' } } };
    }
    if (group === 'agent' && verb === 'start' && startFails !== undefined && startFails !== null) {
      throw new HerdrCommandError(startFails);
    }
    if (group === 'agent' && verb === 'get') {
      gets++;
      return { result: { agent: { agent_session: gets >= sessionAfter ? { value: SESSION } : null } } };
    }
    if (group === 'agent' && verb === 'prompt' && promptFails !== undefined && promptFails !== null) {
      throw new HerdrCommandError(promptFails);
    }
    if (group === 'agent' && verb === 'wait') {
      if (waitFails !== undefined && waitFails !== null) throw new HerdrCommandError(waitFails);
      await new Promise<void>((resolve) => (resolveWait = resolve));
    }
    return null;
  };
  return { run, commands, finishWaiting: () => resolveWait?.() };
}

function createStarter(herdr: ReturnType<typeof fakeHerdr>, overrides: Partial<AgentStarterOptions> = {}) {
  const notices: string[] = [];
  const starter = new AgentStarter({
    runHerdr: herdr.run,
    configDirs: async () => [DEFAULT, PERSONAL],
    home: HOME,
    pickFolder: async () => FOLDER,
    findSession: async (sessionId: string) => `${PERSONAL}:${sessionId}`,
    onNotice: (notice) => notices.push(notice),
    sleep: async () => undefined,
    isDirectory: async () => true,
    randomSuffix: () => 'ab12',
    ...overrides,
  });
  return { starter, notices };
}

const request = (overrides: Partial<{ folder: string; configDir: string; message: string }> = {}) => ({
  folder: FOLDER,
  configDir: PERSONAL,
  message: '  Fix the build  ',
  ...overrides,
});

describe('AgentStarter', () => {
  it('offers the config folders mboard reads, as the person knows them', async () => {
    const { starter } = createStarter(fakeHerdr());
    expect(await starter.choices()).toEqual({
      configDirs: [
        { path: DEFAULT, label: '~/.claude' },
        { path: PERSONAL, label: '~/.claude-personal' },
      ],
    });
  });

  it('opens a tab in the folder under the config folder, starts Claude, sends the message and returns the session', async () => {
    const herdr = fakeHerdr();
    const { starter } = createStarter(herdr);
    await starter.pickFolder();
    expect(await starter.start(request())).toEqual({ kind: 'started', key: `${PERSONAL}:${SESSION}` });
    expect(herdr.commands.slice(0, 3)).toEqual([
      ['tab', 'create', '--cwd', FOLDER, '--label', 'My App', '--no-focus', '--env', `CLAUDE_CONFIG_DIR=${PERSONAL}`],
      ['agent', 'start', 'my-app-ab12', '--kind', 'claude', '--pane', 'w1:p9', '--timeout', '60000'],
      ['agent', 'prompt', 'w1:p9', '--', 'Fix the build'],
    ]);
  });

  it('names no config folder for ~/.claude, which Claude Code uses when none is named', async () => {
    const herdr = fakeHerdr();
    const { starter } = createStarter(herdr);
    await starter.pickFolder();
    await starter.start(request({ configDir: DEFAULT }));
    expect(herdr.commands[0]).toEqual(['tab', 'create', '--cwd', FOLDER, '--label', 'My App', '--no-focus']);
  });

  it.each([
    ['a folder the person didn’t pick', { folder: '/etc' }, AgentStartMessage.notPicked],
    ['a config folder mboard doesn’t read', { configDir: '/tmp/.claude' }, AgentStartMessage.unknownConfig],
    ['an empty message', { message: '   ' }, AgentStartMessage.empty],
    ['a message with control characters', { message: 'hi \u001b[2J' }, AgentStartMessage.controlCharacters],
  ])('refuses %s, and starts nothing', async (_case, overrides, message) => {
    const herdr = fakeHerdr();
    const { starter } = createStarter(herdr);
    await starter.pickFolder();
    await expect(starter.start(request(overrides))).rejects.toThrow(message);
    expect(herdr.commands).toEqual([]);
  });

  it('refuses a picked folder that has gone', async () => {
    const herdr = fakeHerdr();
    const { starter } = createStarter(herdr, { isDirectory: async () => false });
    await starter.pickFolder();
    await expect(starter.start(request())).rejects.toThrow(AgentStartMessage.notFolder);
  });

  it('closes the tab it opened when Claude doesn’t start', async () => {
    const herdr = fakeHerdr({ startFails: 'timeout' });
    const { starter } = createStarter(herdr);
    await starter.pickFolder();
    await expect(starter.start(request())).rejects.toThrow(AgentStartMessage.notStarted);
    expect(herdr.commands.at(-1)).toEqual(['tab', 'close', 'w1:t9']);
  });

  it('shows the tab when Claude asks something first, and sends the message once Claude is ready', async () => {
    const herdr = fakeHerdr({ startFails: 'agent_not_ready' });
    const { starter, notices } = createStarter(herdr);
    await starter.pickFolder();
    expect(await starter.start(request())).toEqual({ kind: 'waiting' });
    expect(herdr.commands).toContainEqual(['tab', 'focus', 'w1:t9']);
    expect(herdr.commands.some((command) => command[1] === 'prompt')).toBe(false);

    herdr.finishWaiting();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(herdr.commands.at(-1)).toEqual(['agent', 'prompt', 'w1:p9', '--', 'Fix the build']);
    expect(notices).toEqual([AgentStartMessage.sentAfterWait('My App')]);
  });

  it('says the message went but the chat can’t open yet when Herdr doesn’t name the session in time', async () => {
    let clock = 0;
    const slow = fakeHerdr({ sessionAfter: Number.POSITIVE_INFINITY });
    const { starter } = createStarter(
      {
        ...slow,
        run: async (args) => {
          if (args[1] === 'get') clock += 5000;
          return slow.run(args);
        },
      },
      { sessionTimeoutMs: 20_000, elapsed: () => clock },
    );
    await starter.pickFolder();
    expect(await starter.start(request())).toEqual({ kind: 'sent' });
    expect(slow.commands.filter((command) => command[1] === 'get').length).toBeLessThanOrEqual(5);
  });

  it('says the message went when the Agents view doesn’t see the session in time', async () => {
    const { starter } = createStarter(fakeHerdr(), { findSession: async () => null });
    await starter.pickFolder();
    expect(await starter.start(request())).toEqual({ kind: 'sent' });
  });

  it('opens the chat, and says so, when Claude started under another config folder', async () => {
    const { starter, notices } = createStarter(fakeHerdr(), {
      findSession: async (sessionId) => `${DEFAULT}:${sessionId}`,
    });
    await starter.pickFolder();
    expect(await starter.start(request())).toEqual({ kind: 'started', key: `${DEFAULT}:${SESSION}` });
    expect(notices).toEqual([AgentStartMessage.otherConfig('~/.claude')]);
  });

  it('never asks for a second start once Claude runs: an untaken message shows the tab, a timed-out one counts as sent', async () => {
    const refused = fakeHerdr({ promptFails: 'agent_blocked' });
    const first = createStarter(refused);
    await first.starter.pickFolder();
    expect(await first.starter.start(request())).toEqual({ kind: 'unsent' });
    expect(refused.commands).toContainEqual(['tab', 'focus', 'w1:t9']);
    expect(refused.commands).not.toContainEqual(['tab', 'close', 'w1:t9']);

    const slow = createStarter(fakeHerdr({ promptFails: 'timed_out' }));
    await slow.starter.pickFolder();
    expect(await slow.starter.start(request())).toEqual({ kind: 'sent' });
  });

  it('says it lost track, rather than that time ran out, when waiting on Claude fails', async () => {
    const herdr = fakeHerdr({ startFails: 'agent_not_ready', waitFails: 'agent_not_found' });
    const { starter, notices } = createStarter(herdr);
    await starter.pickFolder();
    expect(await starter.start(request())).toEqual({ kind: 'waiting' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(notices).toEqual([AgentStartMessage.lostTrack('My App')]);

    const timedOut = fakeHerdr({ startFails: 'agent_not_ready', waitFails: 'timed_out' });
    const second = createStarter(timedOut);
    await second.starter.pickFolder();
    await second.starter.start(request());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(second.notices).toEqual([AgentStartMessage.notReady('My App')]);
  });

  it('starts only in the folder as main stored it, never a relative path the renderer sends', async () => {
    const herdr = fakeHerdr();
    const { starter } = createStarter(herdr, { pickFolder: async () => '/Users/me/Projects/../Projects/My App' });
    expect(await starter.pickFolder()).toBe(FOLDER);
    await expect(starter.start(request({ folder: 'Users/me/Projects/My App' }))).rejects.toThrow(
      AgentStartMessage.notPicked,
    );
    await starter.start(request());
    expect(herdr.commands[0]?.[3]).toBe(FOLDER);
  });

  it('gives a folder that looks like an option a plain tab label', async () => {
    const herdr = fakeHerdr();
    const { starter } = createStarter(herdr, { pickFolder: async () => '/Users/me/--no-focus' });
    await starter.pickFolder();
    await starter.start(request({ folder: '/Users/me/--no-focus' }));
    expect(herdr.commands[0]?.slice(4, 6)).toEqual(['--label', 'no-focus']);
  });

  it('starts nothing when Herdr can’t open a tab', async () => {
    const herdr = fakeHerdr();
    const { starter } = createStarter({
      ...herdr,
      run: async (args) => (args[0] === 'tab' ? Promise.reject(new HerdrCommandError(null)) : herdr.run(args)),
    });
    await starter.pickFolder();
    await expect(starter.start(request())).rejects.toThrow(AgentStartMessage.noTab);
    expect(herdr.commands).toEqual([]);
  });
});
