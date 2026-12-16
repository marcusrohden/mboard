import { describe, expect, it } from 'vitest';
import {
  ProfileConfigMessage,
  type AgentProfile,
  type AgentStartChange,
  type AgentStartRequest,
  type AgentStartSettings,
} from '../../domain';
import { HerdrCommandError } from '../agent-sessions/herdr';
import { AgentStartMessage, AgentStarter, handOverMessage, type AgentStarterOptions } from './agent-starter';

const HOME = '/Users/me';
const FOLDER = '/Users/me/Projects/My App';
const PERSONAL = '/Users/me/.claude-personal';
const DEFAULT = '/Users/me/.claude';
const SESSION = '11111111-2222-3333-4444-555555555555';
const PROJECTS = '/Users/me/Projects';
const APRIL9 = '/Users/me/.claude-april9';
const BSA = '/Users/me/April9/BSA';

/** A Herdr that opens workspace `w9` with tab `w9:t1` and pane `w9:p1`, records every command, and answers as told. */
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
    if (group === 'workspace' && verb === 'create') {
      return {
        result: {
          workspace: { workspace_id: 'w9' },
          tab: { tab_id: 'w9:t1', workspace_id: 'w9' },
          root_pane: { pane_id: 'w9:p1' },
        },
      };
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

/**
 * Agent start settings kept in memory: the active profile's, `personal`, and those of the other profiles in `others`,
 * by id.
 */
function memorySettings(
  initial: Partial<AgentStartSettings> = {},
  others: Record<string, Partial<AgentStartSettings>> = {},
) {
  let saved: AgentStartSettings = { folder: null, claudeConfigDir: PERSONAL, projects: {}, ...initial };
  const otherSaved = new Map<string, AgentStartSettings>(
    Object.entries(others).map(([id, each]) => [id, { folder: null, claudeConfigDir: null, projects: {}, ...each }]),
  );
  const isActive = (profileId: string | undefined): boolean => profileId === undefined || profileId === 'personal';
  const other = (profileId: string | undefined): AgentStartSettings => {
    const found = profileId === undefined ? undefined : otherSaved.get(profileId);
    if (found === undefined) throw new Error('That profile no longer exists. It may have been deleted.');
    return found;
  };
  return {
    read: async (profileId?: string) => (isActive(profileId) ? saved : other(profileId)),
    update: async (change: AgentStartChange, profileId?: string) => {
      const current = isActive(profileId) ? saved : other(profileId);
      const patch = change(current);
      if (patch === null) return false;
      if (isActive(profileId)) saved = { ...saved, ...patch };
      else otherSaved.set(profileId ?? '', { ...current, ...patch });
      return true;
    },
    get saved() {
      return saved;
    },
    savedFor: (profileId: string) => other(profileId),
  };
}

function createStarter(
  herdr: ReturnType<typeof fakeHerdr>,
  overrides: Partial<AgentStarterOptions> = {},
  settings = memorySettings(),
) {
  const notices: string[] = [];
  const starter = new AgentStarter({
    settings,
    profiles: async () => ({ profiles: PROFILES, activeProfileId: 'personal' }),
    runHerdr: herdr.run,
    configDirs: async () => [DEFAULT, PERSONAL],
    home: HOME,
    pickFolder: async () => FOLDER,
    findSession: async (sessionId: string) => `${PERSONAL}:${sessionId}`,
    onNotice: (notice) => notices.push(notice),
    sleep: async () => undefined,
    isDirectory: async () => true,
    randomSuffix: () => 'ab12',
    systemPromptFile: async () => null,
    handOver: async () => '/data/open-agent-prompts/a1b2/prompt.md',
    ...overrides,
  });
  return { starter, notices, settings };
}

const PROFILES: AgentProfile[] = [{ id: 'personal', name: 'Personal', claudeConfigDir: PERSONAL, projects: {} }];

const request = (overrides: Partial<AgentStartRequest> = {}): AgentStartRequest => ({
  folder: FOLDER,
  message: '  Fix the build  ',
  taskTitle: null,
  project: null,
  profileId: null,
  ...overrides,
});

describe('AgentStarter', () => {
  it('offers the config folders mboard reads, as the person knows them, with the profile’s settings and every profile', async () => {
    const { starter } = createStarter(
      fakeHerdr(),
      {},
      memorySettings({ folder: PROJECTS, projects: { mboard: { folder: FOLDER } } }),
    );
    expect(await starter.choices()).toEqual({
      configDirs: [
        { path: DEFAULT, label: '~/.claude' },
        { path: PERSONAL, label: '~/.claude-personal' },
      ],
      folder: PROJECTS,
      claudeConfigDir: PERSONAL,
      projects: { mboard: { folder: FOLDER } },
      profiles: PROFILES,
      activeProfileId: 'personal',
    });
  });

  it('offers a profile’s Claude config as kept, even one mboard no longer reads', async () => {
    const gone = '/Users/me/.claude-gone';
    const { starter } = createStarter(fakeHerdr(), {}, memorySettings({ claudeConfigDir: gone }));
    expect((await starter.choices()).claudeConfigDir).toBe(gone);
  });

  it('keeps the profile’s Claude config, telling who listens, and refuses one mboard doesn’t read', async () => {
    const { starter, settings } = createStarter(fakeHerdr(), {}, memorySettings({ claudeConfigDir: null }));
    const heard: string[] = [];
    starter.onChoicesChange(() => heard.push('changed'));
    expect((await starter.setClaudeConfigDir(DEFAULT)).claudeConfigDir).toBe(DEFAULT);
    expect(settings.saved.claudeConfigDir).toBe(DEFAULT);
    await expect(starter.setClaudeConfigDir('/Users/me/.claude-gone')).rejects.toThrow(AgentStartMessage.unknownConfig);
    expect(settings.saved.claudeConfigDir).toBe(DEFAULT);
    expect(heard).toEqual(['changed']);
  });

  it('runs every change to the agent start settings one at a time, so none undoes another', async () => {
    const { starter, settings } = createStarter(fakeHerdr());
    await Promise.all([
      starter.chooseDefaultFolder(),
      starter.chooseProjectFolder('mboard', null),
      starter.setClaudeConfigDir(DEFAULT),
    ]);
    expect(settings.saved).toEqual({
      folder: FOLDER,
      claudeConfigDir: DEFAULT,
      projects: { mboard: { folder: FOLDER } },
    });
  });

  it('keeps each project’s folder under the name first kept, and forgets it', async () => {
    const { starter, settings } = createStarter(fakeHerdr());
    let choices = await starter.chooseProjectFolder('mboard', null);
    expect(choices.projects).toEqual({ mboard: { folder: FOLDER } });
    await starter.chooseProjectFolder('MBoard', null);
    expect(Object.keys(settings.saved.projects)).toEqual(['mboard']);
    choices = await starter.forgetProject('Mboard');
    expect(choices.projects).toEqual({});
  });

  it('moves a renamed project’s folder to its new name, keeping the folder the new name already had', async () => {
    const { starter, settings } = createStarter(
      fakeHerdr(),
      {},
      memorySettings({ projects: { mboard: { folder: FOLDER }, Notes: { folder: PROJECTS } } }),
    );
    let choices = await starter.renameProject('MBOARD', 'MBoard App');
    expect(choices.projects).toEqual({ Notes: { folder: PROJECTS }, 'MBoard App': { folder: FOLDER } });
    choices = await starter.renameProject('mboard app', 'notes');
    expect(choices.projects).toEqual({ Notes: { folder: PROJECTS } });
    await starter.renameProject('Unknown', 'Other');
    expect(Object.keys(settings.saved.projects)).toEqual(['Notes']);
  });

  it('keeps a home where it is, telling no one, for a rename that only changes case or a project without a home', async () => {
    const { starter, settings } = createStarter(fakeHerdr());
    await starter.chooseProjectFolder('mboard', null);
    const heard: string[] = [];
    starter.onChoicesChange(() => heard.push('changed'));
    await starter.renameProject('mboard', 'MBoard');
    await starter.renameProject('Unknown', 'Other');
    expect(Object.keys(settings.saved.projects)).toEqual(['mboard']);
    expect(heard).toEqual([]);
  });

  it('keeps nothing for a project when the person cancels the folder picker', async () => {
    const { starter, settings } = createStarter(fakeHerdr(), { pickFolder: async () => null });
    await starter.chooseProjectFolder('mboard', null);
    expect(settings.saved.projects).toEqual({});
  });

  it('starts every agent under the profile’s Claude config, and doesn’t change it', async () => {
    const herdr = fakeHerdr();
    const { starter, settings } = createStarter(herdr, {}, memorySettings({ claudeConfigDir: DEFAULT }));
    await starter.pickFolder();
    await starter.start(request());
    expect(herdr.commands[0]).toEqual(['workspace', 'create', '--cwd', FOLDER, '--label', 'My App', '--no-focus']);
    expect(settings.saved.claudeConfigDir).toBe(DEFAULT);
  });

  it.each([
    ['no Claude config chosen', null, AgentStartMessage.noProfileConfig],
    [
      'a Claude config mboard no longer reads',
      '/Users/me/.claude-gone',
      AgentStartMessage.profileConfigGone('~/.claude-gone'),
    ],
  ])('refuses a profile with %s, and starts nothing', async (_case, claudeConfigDir, message) => {
    const herdr = fakeHerdr();
    const { starter } = createStarter(herdr, {}, memorySettings({ claudeConfigDir }));
    await starter.pickFolder();
    await expect(starter.start(request())).rejects.toThrow(message);
    await expect(starter.startInFolder('/Users/me/Vault/Board', 'Go', 'Board')).rejects.toThrow(message);
    expect(herdr.commands).toEqual([]);
  });

  it('starts in the default folder from Settings without asking for it again', async () => {
    const herdr = fakeHerdr();
    const { starter } = createStarter(herdr, {}, memorySettings({ folder: PROJECTS }));
    await starter.start(request({ folder: PROJECTS }));
    expect(herdr.commands[0]?.slice(0, 4)).toEqual(['workspace', 'create', '--cwd', PROJECTS]);
  });

  it('sets the default folder with the folder picker, and clears it', async () => {
    const { starter, settings } = createStarter(fakeHerdr(), {
      pickFolder: async () => '/Users/me/Projects/../Projects',
    });
    expect(await starter.chooseDefaultFolder()).toBe(PROJECTS);
    expect(settings.saved.folder).toBe(PROJECTS);
    await starter.clearDefaultFolder();
    expect(settings.saved.folder).toBeNull();
  });

  it('keeps the default folder when the person cancels the picker', async () => {
    const { starter, settings } = createStarter(
      fakeHerdr(),
      { pickFolder: async () => null },
      memorySettings({ folder: PROJECTS }),
    );
    expect(await starter.chooseDefaultFolder()).toBe(PROJECTS);
    expect(settings.saved.folder).toBe(PROJECTS);
  });

  it('names the workspace of an agent started for a task after the task', async () => {
    const herdr = fakeHerdr();
    const { starter } = createStarter(herdr);
    await starter.pickFolder();
    await starter.start(request({ taskTitle: 'Fix login' }));
    expect(herdr.commands[0]?.slice(4, 6)).toEqual(['--label', 'Fix login']);
  });

  it('opens a workspace in the folder under the config folder, starts Claude, sends the message and returns the session', async () => {
    const herdr = fakeHerdr();
    const { starter } = createStarter(herdr);
    await starter.pickFolder();
    expect(await starter.start(request())).toEqual({ kind: 'started', key: `${PERSONAL}:${SESSION}` });
    expect(herdr.commands.slice(0, 3)).toEqual([
      [
        'workspace',
        'create',
        '--cwd',
        FOLDER,
        '--label',
        'My App',
        '--no-focus',
        '--env',
        `CLAUDE_CONFIG_DIR=${PERSONAL}`,
      ],
      ['agent', 'start', 'my-app-ab12', '--kind', 'claude', '--pane', 'w9:p1', '--timeout', '60000'],
      ['agent', 'prompt', 'w9:p1', 'Fix the build'],
    ]);
  });

  describe('for an agent on a project', () => {
    const withProject = (folder: string) => memorySettings({ projects: { mboard: { folder } } });

    it('starts in the project’s kept folder under the profile’s config', async () => {
      const herdr = fakeHerdr();
      const { starter } = createStarter(herdr, {}, withProject(FOLDER));
      const result = await starter.start(request({ project: 'MBoard' }));
      expect(result).toEqual({ kind: 'started', key: `${PERSONAL}:${SESSION}` });
      expect(herdr.commands[0]).toEqual([
        'workspace',
        'create',
        '--cwd',
        FOLDER,
        '--label',
        'MBoard',
        '--no-focus',
        '--env',
        `CLAUDE_CONFIG_DIR=${PERSONAL}`,
      ]);
    });

    describe('of another profile (ADR 0062)', () => {
      const april9 = (settings: Partial<AgentStartSettings> = {}) =>
        memorySettings({}, { april9: { claudeConfigDir: APRIL9, projects: { BSA: { folder: BSA } }, ...settings } });
      const options = (claudeConfigDir: string | null = APRIL9): Partial<AgentStarterOptions> => ({
        configDirs: async () => [DEFAULT, PERSONAL, APRIL9],
        profiles: async () => ({
          profiles: [
            ...PROFILES,
            { id: 'april9', name: 'April9', claudeConfigDir, projects: { BSA: { folder: BSA } } },
          ],
          activeProfileId: 'personal',
        }),
        findSession: async (sessionId: string) => `${APRIL9}:${sessionId}`,
      });

      it('starts in that profile’s kept folder, under its Claude config', async () => {
        const herdr = fakeHerdr();
        const { starter, notices } = createStarter(herdr, options(), april9());
        const result = await starter.start(request({ folder: BSA, project: 'bsa', profileId: 'april9' }));
        expect(result).toEqual({ kind: 'started', key: `${APRIL9}:${SESSION}` });
        expect(herdr.commands[0]).toEqual([
          'workspace',
          'create',
          '--cwd',
          BSA,
          '--label',
          'bsa',
          '--no-focus',
          '--env',
          `CLAUDE_CONFIG_DIR=${APRIL9}`,
        ]);
        expect(notices).toEqual([]);
      });

      it('starts under the active profile’s config when the request names the active profile', async () => {
        const herdr = fakeHerdr();
        const { starter } = createStarter(herdr, options(), withProject(FOLDER));
        await starter.start(request({ project: 'mboard', profileId: 'personal' }));
        expect(herdr.commands[0]).toContain(`CLAUDE_CONFIG_DIR=${PERSONAL}`);
      });

      it.each([
        ['a project it keeps no folder for', { project: 'Shop' }, AgentStartMessage.projectWithoutFolder],
        [
          'another folder than the one kept',
          { project: 'BSA', folder: PROJECTS },
          AgentStartMessage.projectFolderChanged,
        ],
        ['no project', { project: null }, AgentStartMessage.otherProfileWithoutProject],
        ['a profile that is gone', { project: 'BSA', profileId: 'gone' }, 'That profile no longer exists.'],
      ])('refuses, starting nothing, for %s', async (_case, overrides, message) => {
        const herdr = fakeHerdr();
        const { starter } = createStarter(herdr, options(), april9());
        await expect(starter.start(request({ folder: BSA, profileId: 'april9', ...overrides }))).rejects.toThrow(
          message,
        );
        expect(herdr.commands).toEqual([]);
      });

      it.each([
        ['no Claude config', null, ProfileConfigMessage.otherNone('April9')],
        [
          'one mboard no longer reads',
          '/Users/me/.claude-gone',
          ProfileConfigMessage.otherGone('April9', '~/.claude-gone'),
        ],
      ])('refuses, naming the profile, when it has %s', async (_case, claudeConfigDir, message) => {
        const herdr = fakeHerdr();
        const { starter } = createStarter(herdr, options(claudeConfigDir), april9({ claudeConfigDir }));
        await expect(starter.start(request({ folder: BSA, project: 'BSA', profileId: 'april9' }))).rejects.toThrow(
          message,
        );
        expect(herdr.commands).toEqual([]);
      });

      it('refuses a project’s folder for a profile that is gone, before asking for one', async () => {
        let asked = 0;
        const { starter } = createStarter(
          fakeHerdr(),
          { ...options(), pickFolder: async () => (asked++, FOLDER) },
          april9(),
        );
        await expect(starter.chooseProjectFolder('Shop', 'gone')).rejects.toThrow('That profile no longer exists.');
        expect(asked).toBe(0);
      });

      it('keeps a project’s folder in that profile, not the active one', async () => {
        const settings = april9();
        const { starter } = createStarter(fakeHerdr(), options(), settings);
        await starter.chooseProjectFolder('Shop', 'april9');
        expect(settings.savedFor('april9').projects).toEqual({ BSA: { folder: BSA }, Shop: { folder: FOLDER } });
        expect(settings.saved.projects).toEqual({});
      });
    });

    it('refuses, starting nothing, without a kept folder or with another folder', async () => {
      const herdr = fakeHerdr();
      const other = createStarter(herdr, {}, withProject(PROJECTS));
      await expect(other.starter.start(request({ project: 'mboard' }))).rejects.toThrow(
        AgentStartMessage.projectFolderChanged,
      );
      const unknown = createStarter(herdr);
      await expect(unknown.starter.start(request({ project: 'mboard' }))).rejects.toThrow(
        AgentStartMessage.projectWithoutFolder,
      );
      expect(herdr.commands).toEqual([]);
    });
  });

  it.each([
    ['a folder the person didn’t pick', { folder: '/etc' }, AgentStartMessage.notPicked],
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

  it('closes the workspace it opened when Claude doesn’t start', async () => {
    const herdr = fakeHerdr({ startFails: 'timeout' });
    const { starter } = createStarter(herdr);
    await starter.pickFolder();
    await expect(starter.start(request())).rejects.toThrow(AgentStartMessage.notStarted);
    expect(herdr.commands.at(-1)).toEqual(['workspace', 'close', 'w9']);
  });

  it('shows the workspace when Claude asks something first, and sends the message once Claude is ready', async () => {
    const herdr = fakeHerdr({ startFails: 'agent_not_ready' });
    const { starter, notices } = createStarter(herdr);
    await starter.pickFolder();
    expect(await starter.start(request())).toEqual({ kind: 'waiting' });
    expect(herdr.commands).toContainEqual(['workspace', 'focus', 'w9']);
    expect(herdr.commands.some((command) => command[1] === 'prompt')).toBe(false);

    herdr.finishWaiting();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(herdr.commands.at(-1)).toEqual(['agent', 'prompt', 'w9:p1', 'Fix the build']);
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

  it('never asks for a second start once Claude runs: an untaken message shows the workspace, a timed-out one counts as sent', async () => {
    const refused = fakeHerdr({ promptFails: 'agent_blocked' });
    const first = createStarter(refused);
    await first.starter.pickFolder();
    expect(await first.starter.start(request())).toEqual({ kind: 'unsent' });
    expect(refused.commands).toContainEqual(['workspace', 'focus', 'w9']);
    expect(refused.commands).not.toContainEqual(['workspace', 'close', 'w9']);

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

  it('gives a folder that looks like an option a plain workspace label', async () => {
    const herdr = fakeHerdr();
    const { starter } = createStarter(herdr, { pickFolder: async () => '/Users/me/--no-focus' });
    await starter.pickFolder();
    await starter.start(request({ folder: '/Users/me/--no-focus' }));
    expect(herdr.commands[0]?.slice(4, 6)).toEqual(['--label', 'no-focus']);
  });

  it('starts nothing when Herdr can’t open a workspace', async () => {
    const herdr = fakeHerdr();
    const { starter } = createStarter({
      ...herdr,
      run: async (args) => (args[0] === 'workspace' ? Promise.reject(new HerdrCommandError(null)) : herdr.run(args)),
    });
    await starter.pickFolder();
    await expect(starter.start(request())).rejects.toThrow(AgentStartMessage.noWorkspace);
    expect(herdr.commands).toEqual([]);
  });

  describe('with a system prompt', () => {
    it('starts Claude with the system prompt’s file after Herdr’s own options', async () => {
      const herdr = fakeHerdr();
      const { starter } = createStarter(herdr, { systemPromptFile: async () => '/data/system-prompts/abc.md' });
      await starter.pickFolder();
      await starter.start(request());
      expect(herdr.commands[1]).toEqual([
        'agent',
        'start',
        'my-app-ab12',
        '--kind',
        'claude',
        '--pane',
        'w9:p1',
        '--timeout',
        '60000',
        '--',
        '--append-system-prompt-file',
        '/data/system-prompts/abc.md',
      ]);
    });
  });

  describe('startInFolder, for Open agent', () => {
    const BOARD = '/Users/me/Vault/Board';

    it('starts in the folder main names, under the profile’s config, on no project', async () => {
      const herdr = fakeHerdr();
      const { starter } = createStarter(herdr);
      const result = await starter.startInFolder(BOARD, ' The prompt\u0007 and its tasks ', 'Board');
      expect(result).toEqual({ kind: 'started', key: `${PERSONAL}:${SESSION}` });
      expect(herdr.commands[0]).toEqual([
        'workspace',
        'create',
        '--cwd',
        BOARD,
        '--label',
        'Board',
        '--no-focus',
        '--env',
        `CLAUDE_CONFIG_DIR=${PERSONAL}`,
      ]);
      expect(herdr.commands).toContainEqual(['agent', 'prompt', 'w9:p1', 'The prompt and its tasks']);
    });

    it('hands a message too long for the chat over in a file the agent may read, and asks it to read it', async () => {
      const herdr = fakeHerdr();
      const handedOver: string[] = [];
      const { starter } = createStarter(herdr, {
        handOver: async (text) => {
          handedOver.push(text);
          return '/data/open-agent-prompts/a1b2/prompt.md';
        },
      });
      const long = 'x'.repeat(20_001);
      await starter.startInFolder(BOARD, long, 'Board');
      expect(handedOver).toEqual([long]);
      expect(herdr.commands[1]).toEqual([
        'agent',
        'start',
        'board-ab12',
        '--kind',
        'claude',
        '--pane',
        'w9:p1',
        '--timeout',
        '60000',
        '--',
        '--add-dir',
        '/data/open-agent-prompts/a1b2',
      ]);
      expect(herdr.commands).toContainEqual([
        'agent',
        'prompt',
        'w9:p1',
        handOverMessage('/data/open-agent-prompts/a1b2/prompt.md'),
      ]);
    });

    it('refuses more than it hands over', async () => {
      const herdr = fakeHerdr();
      const { starter } = createStarter(herdr);
      await expect(starter.startInFolder(BOARD, 'x'.repeat(256 * 1024 + 1), 'Board')).rejects.toThrow(
        AgentStartMessage.openAgentTooLong,
      );
      expect(herdr.commands).toEqual([]);
    });
  });
});
