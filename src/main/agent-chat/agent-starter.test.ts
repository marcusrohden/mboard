import { describe, expect, it } from 'vitest';
import type { AgentStartSettings, ProjectHome } from '../../domain';
import { HerdrCommandError } from '../agent-sessions/herdr';
import { AgentStartMessage, AgentStarter, handOverMessage, type AgentStarterOptions } from './agent-starter';

const HOME = '/Users/me';
const FOLDER = '/Users/me/Projects/My App';
const PERSONAL = '/Users/me/.claude-personal';
const DEFAULT = '/Users/me/.claude';
const SESSION = '11111111-2222-3333-4444-555555555555';
const PROJECTS = '/Users/me/Projects';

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

/** Agent start settings kept in memory, as the active profile would keep them. */
function memorySettings(initial: Partial<AgentStartSettings> = {}) {
  let saved: AgentStartSettings = {
    folder: null,
    configDir: null,
    workspaces: null,
    projects: {},
    defaultWorkspaceId: null,
    ...initial,
  };
  return {
    read: async () => saved,
    update: async (patch: Partial<AgentStartSettings>) => {
      saved = { ...saved, ...patch };
    },
    get saved() {
      return saved;
    },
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

const request = (
  overrides: Partial<{
    folder: string;
    configDir: string;
    message: string;
    taskTitle: string | null;
    project: string | null;
  }> = {},
) => ({
  folder: FOLDER,
  configDir: PERSONAL,
  message: '  Fix the build  ',
  taskTitle: null,
  project: null,
  ...overrides,
});

describe('AgentStarter', () => {
  it('offers the config folders mboard reads, as the person knows them, with the default folder and last config', async () => {
    const { starter } = createStarter(fakeHerdr(), {}, memorySettings({ folder: PROJECTS, configDir: PERSONAL }));
    expect(await starter.choices()).toEqual({
      configDirs: [
        { path: DEFAULT, label: '~/.claude' },
        { path: PERSONAL, label: '~/.claude-personal' },
      ],
      folder: PROJECTS,
      configDir: PERSONAL,
      workspaces: [
        { id: 'workspace-default', name: 'Default', configDir: DEFAULT },
        { id: 'workspace-personal', name: 'Personal', configDir: PERSONAL },
      ],
      projects: {},
      defaultWorkspaceId: null,
    });
  });

  it('keeps the workspaces the person edits, refusing a name two share, none, or a config folder it doesn’t read', async () => {
    const { starter, settings } = createStarter(fakeHerdr());
    const choices = await starter.saveWorkspaces([
      { id: null, name: '  April9 ', configDir: DEFAULT },
      { id: 'workspace-personal', name: 'Personal', configDir: PERSONAL },
    ]);
    expect(choices.workspaces).toEqual([
      { id: 'workspace-ab12', name: 'April9', configDir: DEFAULT },
      { id: 'workspace-personal', name: 'Personal', configDir: PERSONAL },
    ]);
    expect(settings.saved.workspaces).toEqual(choices.workspaces);
    await expect(
      starter.saveWorkspaces([
        { id: null, name: 'Same', configDir: DEFAULT },
        { id: 'workspace-personal', name: 'same', configDir: PERSONAL },
      ]),
    ).rejects.toThrow(AgentStartMessage.workspaceNameTaken);
    await expect(starter.saveWorkspaces([{ id: null, name: '  ', configDir: DEFAULT }])).rejects.toThrow(
      AgentStartMessage.workspaceUnnamed,
    );
    await expect(
      starter.saveWorkspaces([{ id: null, name: 'Gone', configDir: '/Users/me/.claude-gone' }]),
    ).rejects.toThrow(AgentStartMessage.workspaceConfigUnknown('Gone'));
    await expect(
      starter.saveWorkspaces([
        { id: 'workspace-personal', name: 'One', configDir: DEFAULT },
        { id: 'workspace-personal', name: 'Two', configDir: PERSONAL },
      ]),
    ).rejects.toThrow(AgentStartMessage.workspaceDuplicate);
    const long = await starter.saveWorkspaces([{ id: null, name: 'x'.repeat(60), configDir: DEFAULT }]);
    expect(long.workspaces[0]?.name).toHaveLength(40);
  });

  it('keeps a workspace whose config folder mboard no longer reads while it is unchanged', async () => {
    const gone = '/Users/me/.claude-gone';
    const { starter } = createStarter(
      fakeHerdr(),
      {},
      memorySettings({ workspaces: [{ id: 'workspace-old', name: 'Old', configDir: gone }] }),
    );
    const choices = await starter.saveWorkspaces([
      { id: 'workspace-old', name: 'Older', configDir: gone },
      { id: null, name: 'New', configDir: DEFAULT },
    ]);
    expect(choices.workspaces.map((workspace) => workspace.name)).toEqual(['Older', 'New']);
  });

  it('runs every change to the agent start settings one at a time, so none undoes another', async () => {
    const { starter, settings } = createStarter(fakeHerdr());
    await Promise.all([
      starter.chooseDefaultFolder(),
      starter.chooseProjectFolder('mboard'),
      starter.setProjectWorkspace('mboard', 'workspace-personal'),
    ]);
    expect(settings.saved.folder).toBe(FOLDER);
    expect(settings.saved.projects).toEqual({
      mboard: { folder: FOLDER, workspaceId: 'workspace-personal' },
    });
  });

  it('keeps each project’s folder and workspace, keeping suggested workspaces once one is chosen, and forgets them', async () => {
    const { starter, settings } = createStarter(fakeHerdr());
    await starter.chooseProjectFolder('mboard');
    let choices = await starter.setProjectWorkspace('MBOARD', 'workspace-personal');
    expect(choices.projects).toEqual({
      mboard: { folder: FOLDER, workspaceId: 'workspace-personal' },
    });
    expect(settings.saved.workspaces?.map((workspace) => workspace.id)).toEqual([
      'workspace-default',
      'workspace-personal',
    ]);
    await expect(starter.setProjectWorkspace('mboard', 'workspace-9')).rejects.toThrow(
      AgentStartMessage.workspaceUnknown,
    );
    choices = await starter.saveWorkspaces([{ id: 'workspace-default', name: 'Default', configDir: DEFAULT }]);
    expect(choices.projects).toEqual({ mboard: { folder: FOLDER, workspaceId: null } });
    await starter.chooseProjectFolder('MBoard');
    expect(Object.keys(settings.saved.projects)).toEqual(['mboard']);
    choices = await starter.forgetProject('Mboard');
    expect(choices.projects).toEqual({});
  });

  it('keeps a default workspace, keeping the suggested ones as the person’s, and drops it with its workspace', async () => {
    const { starter, settings } = createStarter(fakeHerdr());
    const heard: string[] = [];
    starter.onChoicesChange(() => heard.push('changed'));
    let choices = await starter.setDefaultWorkspace('workspace-personal');
    expect(choices.defaultWorkspaceId).toBe('workspace-personal');
    expect(settings.saved.workspaces?.map((workspace) => workspace.id)).toEqual([
      'workspace-default',
      'workspace-personal',
    ]);
    await expect(starter.setDefaultWorkspace('workspace-9')).rejects.toThrow(AgentStartMessage.workspaceUnknown);
    choices = await starter.saveWorkspaces([{ id: 'workspace-default', name: 'Default', configDir: DEFAULT }]);
    expect(choices.defaultWorkspaceId).toBeNull();
    expect(heard).toEqual(['changed', 'changed']);
  });

  it('moves a renamed project’s folder and workspace to its new name, keeping what the new name already had', async () => {
    const { starter, settings } = createStarter(fakeHerdr());
    await starter.chooseProjectFolder('mboard');
    await starter.setProjectWorkspace('mboard', 'workspace-personal');
    let choices = await starter.renameProject('MBOARD', 'MBoard App');
    expect(choices.projects).toEqual({ 'MBoard App': { folder: FOLDER, workspaceId: 'workspace-personal' } });

    await starter.setProjectWorkspace('Notes', 'workspace-default');
    choices = await starter.renameProject('mboard app', 'Notes');
    expect(choices.projects).toEqual({ Notes: { folder: FOLDER, workspaceId: 'workspace-default' } });
    choices = await starter.renameProject('Unknown', 'Other');
    expect(Object.keys(settings.saved.projects)).toEqual(['Notes']);
  });

  it('keeps a home where it is, telling no one, for a rename that only changes case or a project without a home', async () => {
    const { starter, settings } = createStarter(fakeHerdr());
    await starter.chooseProjectFolder('mboard');
    const heard: string[] = [];
    starter.onChoicesChange(() => heard.push('changed'));
    await starter.renameProject('mboard', 'MBoard');
    await starter.renameProject('Unknown', 'Other');
    expect(Object.keys(settings.saved.projects)).toEqual(['mboard']);
    expect(heard).toEqual([]);
  });

  it('keeps nothing for a project when the person cancels the folder picker', async () => {
    const { starter, settings } = createStarter(fakeHerdr(), { pickFolder: async () => null });
    await starter.chooseProjectFolder('mboard');
    expect(settings.saved.projects).toEqual({});
  });

  it('forgets a last config folder mboard no longer reads', async () => {
    const { starter } = createStarter(fakeHerdr(), {}, memorySettings({ configDir: '/Users/me/.claude-gone' }));
    expect((await starter.choices()).configDir).toBeNull();
  });

  it('remembers the config folder an agent started under, for the next one', async () => {
    const { starter, settings } = createStarter(fakeHerdr());
    await starter.pickFolder();
    await starter.start(request({ configDir: DEFAULT }));
    expect(settings.saved.configDir).toBe(DEFAULT);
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
    const withHome = (home: ProjectHome, defaultWorkspaceId: string | null = null) =>
      memorySettings({
        workspaces: [
          { id: 'workspace-personal', name: 'Personal', configDir: PERSONAL },
          { id: 'workspace-gone', name: 'Gone', configDir: '/Users/me/.claude-gone' },
        ],
        projects: { mboard: home },
        defaultWorkspaceId,
      });

    it('starts in the project’s kept folder under its workspace’s config, whatever config is asked for', async () => {
      const herdr = fakeHerdr();
      const { starter, settings } = createStarter(
        herdr,
        {},
        withHome({ folder: FOLDER, workspaceId: 'workspace-personal' }),
      );
      const result = await starter.start(request({ project: 'MBoard', configDir: DEFAULT }));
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
      expect(settings.saved.configDir).toBe(PERSONAL);
    });

    it('starts under the config asked for when the project has no workspace, or its workspace has gone', async () => {
      const herdr = fakeHerdr();
      const { starter } = createStarter(herdr, {}, withHome({ folder: FOLDER, workspaceId: null }));
      await starter.start(request({ project: 'mboard', configDir: DEFAULT }));
      expect(herdr.commands[0]).not.toContain(`CLAUDE_CONFIG_DIR=${PERSONAL}`);
      await expect(
        starter.start(request({ project: 'mboard', configDir: '/Users/me/.claude-unknown' })),
      ).rejects.toThrow(AgentStartMessage.unknownConfig);
    });

    it('starts under the default workspace’s config when the project has no workspace of its own', async () => {
      const herdr = fakeHerdr();
      const { starter } = createStarter(
        herdr,
        {},
        withHome({ folder: FOLDER, workspaceId: null }, 'workspace-personal'),
      );
      await starter.start(request({ project: 'mboard', configDir: DEFAULT }));
      expect(herdr.commands[0]).toContain(`CLAUDE_CONFIG_DIR=${PERSONAL}`);
    });

    it('refuses, starting nothing, without a kept folder, with another folder, or under a config it no longer reads', async () => {
      const herdr = fakeHerdr();
      const none = createStarter(herdr, {}, withHome({ folder: null, workspaceId: 'workspace-personal' }));
      await expect(none.starter.start(request({ project: 'mboard' }))).rejects.toThrow(
        AgentStartMessage.projectWithoutFolder,
      );
      const other = createStarter(herdr, {}, withHome({ folder: PROJECTS, workspaceId: null }));
      await expect(other.starter.start(request({ project: 'mboard' }))).rejects.toThrow(
        AgentStartMessage.projectFolderChanged,
      );
      const gone = createStarter(herdr, {}, withHome({ folder: FOLDER, workspaceId: 'workspace-gone' }));
      await expect(gone.starter.start(request({ project: 'mboard' }))).rejects.toThrow(
        AgentStartMessage.workspaceConfigUnknown('Gone'),
      );
      const unknown = createStarter(herdr);
      await expect(unknown.starter.start(request({ project: 'mboard' }))).rejects.toThrow(
        AgentStartMessage.projectWithoutFolder,
      );
      expect(herdr.commands).toEqual([]);
    });
  });

  it('names no config folder for ~/.claude, which Claude Code uses when none is named', async () => {
    const herdr = fakeHerdr();
    const { starter } = createStarter(herdr);
    await starter.pickFolder();
    await starter.start(request({ configDir: DEFAULT }));
    expect(herdr.commands[0]).toEqual(['workspace', 'create', '--cwd', FOLDER, '--label', 'My App', '--no-focus']);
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

    it('starts in the folder main names, under the default workspace’s config, on no project', async () => {
      const herdr = fakeHerdr();
      const settings = memorySettings({
        workspaces: [{ id: 'workspace-personal', name: 'Personal', configDir: PERSONAL }],
        defaultWorkspaceId: 'workspace-personal',
        configDir: DEFAULT,
      });
      const { starter } = createStarter(herdr, {}, settings);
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

    it('falls back to the last config used, then the first mboard reads', async () => {
      const lastUsed = fakeHerdr();
      await createStarter(lastUsed, {}, memorySettings({ configDir: PERSONAL })).starter.startInFolder(
        BOARD,
        'Go',
        'Board',
      );
      expect(lastUsed.commands[0]).toContain(`CLAUDE_CONFIG_DIR=${PERSONAL}`);
      const first = fakeHerdr();
      await createStarter(first).starter.startInFolder(BOARD, 'Go', 'Board');
      expect(first.commands[0]).not.toContain('--env');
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

    it('refuses more than it hands over, or a default workspace whose config mboard no longer reads', async () => {
      const herdr = fakeHerdr();
      const { starter } = createStarter(herdr);
      await expect(starter.startInFolder(BOARD, 'x'.repeat(256 * 1024 + 1), 'Board')).rejects.toThrow(
        AgentStartMessage.openAgentTooLong,
      );
      const gone = createStarter(
        herdr,
        {},
        memorySettings({
          workspaces: [{ id: 'workspace-gone', name: 'Gone', configDir: '/Users/me/.claude-gone' }],
          defaultWorkspaceId: 'workspace-gone',
        }),
      );
      await expect(gone.starter.startInFolder(BOARD, 'Go', 'Board')).rejects.toThrow(
        AgentStartMessage.workspaceConfigUnknown('Gone'),
      );
      expect(herdr.commands).toEqual([]);
    });
  });
});
