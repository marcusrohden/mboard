import { describe, expect, it, vi } from 'vitest';
import type {
  AgeThresholds,
  AppUpdateStatus,
  BoardSnapshot,
  NewTaskInput,
  RevertExpectation,
  Task,
} from '../../shared/contract';
import { IPC } from '../../shared/contract';
import {
  DEFAULT_AGENT_SETTINGS,
  MAX_CHAT_MESSAGE_LENGTH,
  startAgentPromptLibrary,
  type AgentStartChoices,
} from '../../domain';
import type {
  AgentPromptDraft,
  AgentSessionsSnapshot,
  AgentSettings,
  ProfileList,
  TaskComment,
} from '../../shared/contract';
import type { AgentSessions, BoardService, BoardSetupService, Profiles } from '../ports';
import { createInvokeHandlers, type InvokeHandlerDependencies } from './invoke-handlers';

const SNAPSHOT: BoardSnapshot = {
  tasks: [],
  unreadable: [],
  projectColours: {},
  now: '2026-11-16T09:30:00',
  today: '2026-11-16',
};
const TASK = { id: 'tasks/A.md', title: 'A' } as Task;
const UPDATE_STATUS: AppUpdateStatus = {
  currentVersion: '0.1.0',
  stage: { kind: 'available', version: '0.2.0', installBlocker: null },
};
const THRESHOLDS: AgeThresholds = { nudgeFrom: 3, stallingFrom: 5, staleFrom: 8 };
const EXPECTED: RevertExpectation = { historyLength: 4, at: '2026-11-16 09:30', text: 'Moved from To do to Done' };
const EMPTY_CHOICES: AgentStartChoices = {
  configDirs: [],
  folder: null,
  claudeConfigDir: null,
  projects: {},
  profiles: [],
  activeProfileId: 'default',
};

const PROMPTS = startAgentPromptLibrary('timesheet', 'List my work.', new Date(2026, 10, 23, 9, 30));
const COMMENT: TaskComment = { at: '2026-11-17 09:00', text: 'Client replied' };
const EDITED_COMMENT: TaskComment = { ...COMMENT, edited: true };
const DRAFT: AgentPromptDraft = { name: 'Standup', text: 'Summarise yesterday.' };
const PROFILES: ProfileList = { profiles: [{ id: 'work', name: 'Work', boardPath: '/Vault/Work' }], activeId: 'work' };
const SESSION_KEY = '/Users/me/.claude:11111111-2222-3333-4444-555555555555';
const SESSIONS: AgentSessionsSnapshot = { sessions: [], containers: [], now: 1_797_000_000_000 };
const NEW_TASK: NewTaskInput = {
  title: 'A',
  status: 'To do',
  project: null,
  due: null,
  description: '',
};

function fakeDependencies(overrides: Partial<InvokeHandlerDependencies> = {}) {
  const board = {
    snapshot: vi.fn(() => SNAPSHOT),
    createTask: vi.fn(async () => TASK),
    editTask: vi.fn(async () => TASK),
    addComment: vi.fn(async () => TASK),
    changeCommentDate: vi.fn(async () => TASK),
    editComment: vi.fn(async () => TASK),
    moveTask: vi.fn(async () => TASK),
    archiveTask: vi.fn(async () => TASK),
    archiveAllDone: vi.fn(async () => 2),
    restoreTask: vi.fn(async () => TASK),
    revertTask: vi.fn(async () => TASK),
    deleteTask: vi.fn(async () => undefined),
    setProjectColour: vi.fn(async () => undefined),
    renameProject: vi.fn(async (_from: string, to: string) => ({ project: to, renamed: 1, moves: [] })),
    projectNotePath: vi.fn(async (project: string) => `/Vault/Board/projects/${project}.md`),
    absolutePath: vi.fn((id: string) => `/Vault/Board/${id}`),
  };
  const setup = {
    getAppState: vi.fn(async () => ({ kind: 'needsSetup' as const })),
    choose: vi.fn(async (folder: string) => ({ kind: 'rejected' as const, path: folder, message: 'No' })),
    confirm: vi.fn(async (folder: string) => ({ kind: 'rejected' as const, path: folder, message: 'No' })),
    retry: vi.fn(async () => ({ kind: 'needsSetup' as const })),
  };
  const profiles = {
    list: vi.fn(async () => PROFILES),
    switchTo: vi.fn(async () => PROFILES),
    create: vi.fn(async () => PROFILES),
    rename: vi.fn(async () => PROFILES),
    remove: vi.fn(async () => PROFILES),
    onChange: vi.fn(() => () => undefined),
  };
  const platform = {
    preferences: vi.fn(() => ({ openAtLogin: true, notificationsAvailable: null })),
    setOpenAtLogin: vi.fn(async (enabled: boolean) => ({ openAtLogin: enabled, notificationsAvailable: null })),
    reminderBanner: vi.fn(() => []),
    dismissReminderBanner: vi.fn(() => undefined),
  };
  const appUpdates = {
    status: vi.fn(() => UPDATE_STATUS),
    onChange: vi.fn(() => () => undefined),
    check: vi.fn(async () => UPDATE_STATUS),
    install: vi.fn(async () => undefined),
    openReleasePage: vi.fn(async () => undefined),
  };
  const settingsRequests = { take: vi.fn(() => true) };
  const ageThresholds = {
    get: vi.fn(() => THRESHOLDS),
    set: vi.fn(async (next: AgeThresholds) => next),
  };
  const viewPreferences = {
    read: vi.fn(async () => ({ 'mboard.agentsLayout': 'cards' })),
    set: vi.fn(async () => ({})),
  };
  const agent = {
    settings: vi.fn(async () => DEFAULT_AGENT_SETTINGS),
    saveSettings: vi.fn(async (next: AgentSettings) => next),
    open: vi.fn(async () => ({ kind: 'started' as const, key: '/Users/me/.claude:open' })),
    onSettingsChange: vi.fn(() => () => undefined),
    reloadSettings: vi.fn(async () => DEFAULT_AGENT_SETTINGS),
    systemPrompt: vi.fn(async () => 'Use pnpm.'),
    saveSystemPrompt: vi.fn(async (prompt: string | null) => prompt),
  };
  const agentPrompts = {
    load: vi.fn(async () => PROMPTS),
    create: vi.fn(async () => PROMPTS),
    save: vi.fn(async () => PROMPTS),
    remove: vi.fn(async () => PROMPTS),
    select: vi.fn(async () => PROMPTS),
    promptText: vi.fn(async () => 'List my work.'),
  };
  const agentSessions = {
    snapshot: vi.fn(() => SESSIONS),
    onChange: vi.fn(() => () => undefined),
    watch: vi.fn(async () => SESSIONS),
    unwatch: vi.fn(() => undefined),
    stop: vi.fn(async () => undefined),
    close: vi.fn(() => undefined),
  } satisfies AgentSessions;
  const dependencies: InvokeHandlerDependencies = {
    board: board as unknown as BoardService,
    setup: setup as unknown as BoardSetupService,
    profiles: profiles satisfies Profiles,
    platform,
    ageThresholds,
    viewPreferences,
    agent,
    agentPrompts,
    agentSessions,
    agentChat: {
      onChange: vi.fn(() => () => undefined),
      onNotice: vi.fn(() => () => undefined),
      watch: vi.fn(async (key: string) => ({
        key,
        entries: [],
        status: null,
        screen: null,
        overlay: null,
        fallback: null,
        handoff: null,
        continuedAs: null,
        isHerdrAnswering: true,
        unsentNote: null,
        questionHook: null,
      })),
      unwatch: vi.fn(() => undefined),
      send: vi.fn(async () => undefined),
      interrupt: vi.fn(async () => undefined),
      answer: vi.fn(async () => undefined),
      pressTerminalKey: vi.fn(async () => undefined),
      typeIntoTerminal: vi.fn(async () => undefined),
      answerQuestion: vi.fn(async () => undefined),
      command: vi.fn(async () => undefined),
      slashCommands: vi.fn(async () => []),
      setUpQuestionHook: vi.fn(async () => ({ added: [], failed: [] })),
      close: vi.fn(() => undefined),
    },
    chatImages: { save: vi.fn(async () => '/tmp/mboard-chat-images/a.png') },
    profileProjects: { list: vi.fn(async () => [{ profileId: 'april9', projects: ['BSA'] }]) },
    agentStarter: {
      choices: vi.fn(async () => EMPTY_CHOICES),
      setClaudeConfigDir: vi.fn(async () => EMPTY_CHOICES),
      chooseProjectFolder: vi.fn(async () => EMPTY_CHOICES),
      forgetProject: vi.fn(async () => EMPTY_CHOICES),
      renameProject: vi.fn(async () => EMPTY_CHOICES),
      pickFolder: vi.fn(async () => '/Users/me/proj'),
      chooseDefaultFolder: vi.fn(async () => '/Users/me/Projects'),
      clearDefaultFolder: vi.fn(async () => undefined),
      start: vi.fn(async () => ({ kind: 'sent' as const })),
      startInFolder: vi.fn(async () => ({ kind: 'sent' as const })),
      onChoicesChange: vi.fn(() => () => undefined),
    },
    appUpdates,
    settingsRequests,
    pickBoardFolder: vi.fn(async () => '/Vault/Board'),
    openInObsidian: vi.fn(async () => undefined),
    openExternal: vi.fn(async () => undefined),
    ...overrides,
  };
  return {
    dependencies,
    viewPreferences,
    board,
    setup,
    profiles,
    platform,
    ageThresholds,
    agent,
    agentPrompts,
    agentSessions,
    appUpdates,
    settingsRequests,
  };
}

describe('createInvokeHandlers', () => {
  it('has a handler for every invoke method in the contract', () => {
    const handlers = createInvokeHandlers(fakeDependencies().dependencies);
    expect(Object.keys(handlers).sort()).toEqual(Object.keys(IPC.invoke).sort());
  });

  it('lists the other profiles’ projects for New agent, without arguments', async () => {
    const { dependencies } = fakeDependencies();
    const handlers = createInvokeHandlers(dependencies);

    await expect(handlers.getProfileProjects()).resolves.toEqual([{ profileId: 'april9', projects: ['BSA'] }]);
    await expect(handlers.getProfileProjects('april9')).rejects.toThrow();
  });

  it('edits the profile’s Claude config and project homes only with a folder and names it can keep', async () => {
    const { dependencies } = fakeDependencies();
    const handlers = createInvokeHandlers(dependencies);
    const starter = dependencies.agentStarter;

    await handlers.setProfileClaudeConfig('/Users/me/.claude-april9');
    expect(starter.setClaudeConfigDir).toHaveBeenCalledWith('/Users/me/.claude-april9');
    await handlers.chooseProjectFolder('  my   project ', null);
    expect(starter.chooseProjectFolder).toHaveBeenCalledWith('my project', null);
    await handlers.chooseProjectFolder('BSA', 'april9');
    expect(starter.chooseProjectFolder).toHaveBeenLastCalledWith('BSA', 'april9');
    await expect(handlers.chooseProjectFolder('BSA')).rejects.toThrow();
    for (const profileId of ['', '../x', 3, 'a b']) {
      await expect(handlers.chooseProjectFolder('BSA', profileId)).rejects.toThrow(/profile id/);
    }
    await handlers.forgetProjectHome('mboard');
    expect(starter.forgetProject).toHaveBeenCalledWith('mboard');

    for (const project of ['', '   ', 3, 'a\tb', 'a\nb', '__proto__', 'x'.repeat(201)]) {
      await expect(handlers.chooseProjectFolder(project, null)).rejects.toThrow(/project/);
    }
    await expect(handlers.setProfileClaudeConfig(3)).rejects.toThrow(/Claude config folder/);
    for (const configDir of ['relative/.claude', '/a\nb', `/${'x'.repeat(4096)}`]) {
      await expect(handlers.setProfileClaudeConfig(configDir)).rejects.toThrow(/Claude config folder/);
    }
    await expect(handlers.setProfileClaudeConfig()).rejects.toThrow();
  });

  it('reads view preferences, and keeps only one mboard knows with a value it can keep', async () => {
    const { dependencies, viewPreferences } = fakeDependencies();
    const handlers = createInvokeHandlers(dependencies);

    await expect(handlers.getViewPreferences()).resolves.toEqual({ 'mboard.agentsLayout': 'cards' });
    await handlers.setViewPreference('mboard.agentChatWidth', '480');
    expect(viewPreferences.set).toHaveBeenCalledWith('mboard.agentChatWidth', '480');
    await expect(handlers.setViewPreference('mboard.other', 'x')).rejects.toThrow('must be one of');
    await expect(handlers.setViewPreference('mboard.agentsLayout', 'a\nb')).rejects.toThrow('control characters');
    await expect(handlers.setViewPreference('mboard.agentsLayout', 3)).rejects.toThrow('text');
    await expect(handlers.setViewPreference('mboard.agentsLayout')).rejects.toThrow();
  });

  it('passes validated arguments through to the board', async () => {
    const { dependencies, board } = fakeDependencies();
    const handlers = createInvokeHandlers(dependencies);

    await expect(handlers.createTask(NEW_TASK)).resolves.toBe(TASK);
    await handlers.editTask('tasks/A.md', { field: 'project', value: null });
    await handlers.moveTask('tasks/A.md', 'Done', null, null);
    await handlers.moveTask('tasks/A.md', 'With client', 'tasks/B.md', 'Sent the quote');
    await expect(handlers.archiveAllDone()).resolves.toBe(2);
    await expect(handlers.getSnapshot()).resolves.toBe(SNAPSHOT);
    await handlers.revertTask('tasks/A.md', 2, EXPECTED);
    await handlers.changeCommentDate('tasks/A.md', COMMENT, '2026-11-16T09:00');
    await handlers.changeCommentDate('tasks/A.md', EDITED_COMMENT, '2026-11-16T09:00');
    await handlers.editComment('tasks/A.md', EDITED_COMMENT, 'Client replied on Friday');
    await handlers.setProjectColour('Acme', 'teal');
    await handlers.setProjectColour('Acme', null);
    await expect(handlers.renameProject('Acme', 'Globex')).resolves.toEqual({
      project: 'Globex',
      renamed: 1,
      moves: [],
    });

    expect(board.createTask).toHaveBeenCalledWith(NEW_TASK);
    expect(board.editTask).toHaveBeenCalledWith('tasks/A.md', { field: 'project', value: null });
    expect(board.moveTask).toHaveBeenCalledWith('tasks/A.md', 'Done', null, null);
    expect(board.moveTask).toHaveBeenCalledWith('tasks/A.md', 'With client', 'tasks/B.md', 'Sent the quote');
    expect(board.revertTask).toHaveBeenCalledWith('tasks/A.md', 2, EXPECTED);
    expect(board.changeCommentDate).toHaveBeenCalledWith('tasks/A.md', COMMENT, '2026-11-16T09:00');
    expect(board.changeCommentDate).toHaveBeenCalledWith('tasks/A.md', EDITED_COMMENT, '2026-11-16T09:00');
    expect(board.editComment).toHaveBeenCalledWith('tasks/A.md', EDITED_COMMENT, 'Client replied on Friday');
    expect(board.setProjectColour).toHaveBeenNthCalledWith(1, 'Acme', 'teal');
    expect(board.setProjectColour).toHaveBeenNthCalledWith(2, 'Acme', null);
    expect(board.renameProject).toHaveBeenCalledWith('Acme', 'Globex');
    expect(dependencies.agentStarter.renameProject).toHaveBeenCalledWith('Acme', 'Globex');
  });

  it('moves the project’s folder from the name the board matched, spaces run together', async () => {
    const { dependencies } = fakeDependencies();
    await createInvokeHandlers(dependencies).renameProject('  Acme   Corp ', 'Globex');
    expect(dependencies.agentStarter.renameProject).toHaveBeenCalledWith('Acme Corp', 'Globex');
  });

  it('keeps the board’s rename when moving the project’s folder fails', async () => {
    const { dependencies } = fakeDependencies();
    vi.mocked(dependencies.agentStarter.renameProject).mockRejectedValueOnce(new Error('disk full'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(createInvokeHandlers(dependencies).renameProject('Acme', 'Globex')).resolves.toEqual(
      expect.objectContaining({ project: 'Globex' }),
    );
  });

  it('accepts every column, including Internal and With client', async () => {
    const { dependencies, board } = fakeDependencies();
    const handlers = createInvokeHandlers(dependencies);

    for (const status of ['To do', 'In progress', 'Internal', 'With client', 'Done'] as const) {
      await handlers.createTask({ ...NEW_TASK, status });
      await handlers.moveTask('tasks/A.md', status, null, null);
      expect(board.createTask).toHaveBeenLastCalledWith({ ...NEW_TASK, status });
      expect(board.moveTask).toHaveBeenLastCalledWith('tasks/A.md', status, null, null);
    }
  });

  it.each([
    ['createTask with a missing field', 'createTask', [{ title: 'A' }]],
    ['createTask with an extra field', 'createTask', [{ ...NEW_TASK, order: 1 }]],
    ['createTask with an unknown column', 'createTask', [{ ...NEW_TASK, status: 'Blocked' }]],
    ['createTask with a responsibility', 'createTask', [{ ...NEW_TASK, responsibility: 'Client' }]],
    [
      'editTask of the removed responsibility',
      'editTask',
      ['tasks/A.md', { field: 'responsibility', value: 'Client' }],
    ],
    ['moveTask to a column in another case', 'moveTask', ['tasks/A.md', 'with client', null, null]],
    ['editTask with an unknown field', 'editTask', ['tasks/A.md', { field: 'status', value: 'Done' }]],
    ['editTask with a wrongly typed value', 'editTask', ['tasks/A.md', { field: 'title', value: 7 }]],
    ['moveTask with a numeric neighbour', 'moveTask', ['tasks/A.md', 'Done', 3, null]],
    ['moveTask without a comment argument', 'moveTask', ['tasks/A.md', 'Done', null]],
    ['moveTask with a numeric comment', 'moveTask', ['tasks/A.md', 'Done', null, 7]],
    ['addComment without text', 'addComment', ['tasks/A.md']],
    ['changeCommentDate without a date', 'changeCommentDate', ['tasks/A.md', COMMENT]],
    ['changeCommentDate with a numeric date', 'changeCommentDate', ['tasks/A.md', COMMENT, 20261116]],
    ['changeCommentDate with comment text only', 'changeCommentDate', ['tasks/A.md', 'Hi', '2026-11-16 09:00']],
    [
      'changeCommentDate with an extra comment key',
      'changeCommentDate',
      ['tasks/A.md', { ...COMMENT, ledger: {} }, '2026-11-16 09:00'],
    ],
    [
      'changeCommentDate with a wrongly typed comment time',
      'changeCommentDate',
      ['tasks/A.md', { ...COMMENT, at: null }, '2026-11-16 09:00'],
    ],
    [
      'changeCommentDate with a false edited mark',
      'changeCommentDate',
      ['tasks/A.md', { ...COMMENT, edited: false }, '2026-11-16 09:00'],
    ],
    ['editComment without text', 'editComment', ['tasks/A.md', COMMENT]],
    ['editComment with numeric text', 'editComment', ['tasks/A.md', COMMENT, 7]],
    ['editComment with an extra comment key', 'editComment', ['tasks/A.md', { ...COMMENT, ledger: {} }, 'New']],
    ['deleteTask with an object id', 'deleteTask', [{ id: 'tasks/A.md' }]],
    ['setOpenAtLogin with text', 'setOpenAtLogin', ['yes']],
    ['setProjectColour with a colour outside the palette', 'setProjectColour', ['Acme', 'magenta']],
    ['setProjectColour without a colour', 'setProjectColour', ['Acme']],
    ['setProjectColour with a numeric project', 'setProjectColour', [7, 'red']],
    ['renameProject without a new name', 'renameProject', ['Acme']],
    ['renameProject with a numeric new name', 'renameProject', ['Acme', 7]],
    ['openProjectNote with an object', 'openProjectNote', [{ project: 'Acme' }]],
    ['setAgeThresholds without one threshold', 'setAgeThresholds', [{ nudgeFrom: 3, stallingFrom: 5 }]],
    ['setAgeThresholds with an extra key', 'setAgeThresholds', [{ ...THRESHOLDS, greenFrom: 0 }]],
    ['setAgentSettings without columns', 'setAgentSettings', [{}]],
    [
      'setAgentSettings with the prompt it no longer keeps',
      'setAgentSettings',
      [{ ...DEFAULT_AGENT_SETTINGS, prompt: '' }],
    ],
    ['setAgentSettings with an extra key', 'setAgentSettings', [{ ...DEFAULT_AGENT_SETTINGS, cwd: '/' }]],
    [
      'setAgentSettings with the terminal it no longer keeps',
      'setAgentSettings',
      [{ ...DEFAULT_AGENT_SETTINGS, terminal: 'Ghostty' }],
    ],
    ['setAgentSystemPrompt with a number', 'setAgentSystemPrompt', [7]],
    ['setAgentSystemPrompt with a prompt too long', 'setAgentSystemPrompt', ['x'.repeat(MAX_CHAT_MESSAGE_LENGTH + 1)]],
    ['setAgentSettings with a column as text', 'setAgentSettings', [{ ...DEFAULT_AGENT_SETTINGS, columns: 'Done' }]],
    [
      'setAgentSettings with an unknown column',
      'setAgentSettings',
      [{ ...DEFAULT_AGENT_SETTINGS, columns: ['Pending'] }],
    ],
    ['openAgent with a command for a prompt id', 'openAgent', ['rm -rf ~']],
    ['openAgent without a prompt id', 'openAgent', []],
    ['openAgent with the prompt text', 'openAgent', [{ text: 'List my work.' }]],
    ['getAgentPrompts with an argument', 'getAgentPrompts', ['timesheet']],
    ['createAgentPrompt without a draft', 'createAgentPrompt', []],
    ['createAgentPrompt with an extra key', 'createAgentPrompt', [{ ...DRAFT, id: 'mine' }]],
    ['createAgentPrompt with a numeric name', 'createAgentPrompt', [{ name: 7, text: '' }]],
    ['createAgentPrompt with far too long a prompt', 'createAgentPrompt', [{ name: 'Big', text: 'x'.repeat(30_000) }]],
    ['saveAgentPrompt without a draft', 'saveAgentPrompt', ['timesheet']],
    ['saveAgentPrompt with a path for an id', 'saveAgentPrompt', ['../settings', DRAFT]],
    ['deleteAgentPrompt with an object id', 'deleteAgentPrompt', [{ id: 'timesheet' }]],
    ['selectAgentPrompt with an empty id', 'selectAgentPrompt', ['']],
    ['getProfiles with an argument', 'getProfiles', ['work']],
    ['switchProfile with a path for an id', 'switchProfile', ['../settings']],
    ['switchProfile without an id', 'switchProfile', []],
    ['createProfile with a numeric name', 'createProfile', [7]],
    ['createProfile with far too long a name', 'createProfile', ['n'.repeat(5_000)]],
    ['renameProfile without a name', 'renameProfile', ['work']],
    ['deleteProfile with an object id', 'deleteProfile', [{ id: 'work' }]],
    ['getAgentSettings with an argument', 'getAgentSettings', [DEFAULT_AGENT_SETTINGS]],
    ['getAgeThresholds with an argument', 'getAgeThresholds', [THRESHOLDS]],
    ['getSnapshot with an argument', 'getSnapshot', [1]],
    ['installAppUpdate with a version', 'installAppUpdate', ['0.2.0']],
    ['openAppUpdateReleasePage with a URL', 'openAppUpdateReleasePage', ['https://example.com']],
    ['checkForAppUpdate with an argument', 'checkForAppUpdate', [true]],
    ['revertTask without an expectation', 'revertTask', ['tasks/A.md', 2]],
    ['revertTask with a negative entry index', 'revertTask', ['tasks/A.md', -1, EXPECTED]],
    ['revertTask with a fractional entry index', 'revertTask', ['tasks/A.md', 1.5, EXPECTED]],
    ['revertTask with an entry index as text', 'revertTask', ['tasks/A.md', '2', EXPECTED]],
    ['revertTask with an extra expectation key', 'revertTask', ['tasks/A.md', 2, { ...EXPECTED, ledger: {} }]],
    ['revertTask with a missing expectation key', 'revertTask', ['tasks/A.md', 2, { historyLength: 4, at: '' }]],
    [
      'revertTask with a wrongly typed history length',
      'revertTask',
      ['tasks/A.md', 2, { ...EXPECTED, historyLength: '4' }],
    ],
    ['revertTask with a wrongly typed entry text', 'revertTask', ['tasks/A.md', 2, { ...EXPECTED, text: null }]],
    ['watchAgentSessions with an argument', 'watchAgentSessions', [SESSION_KEY]],
    ['stopAgentSession without a pid', 'stopAgentSession', [SESSION_KEY]],
    ['stopAgentSession with a pid as text', 'stopAgentSession', [SESSION_KEY, '4242', false]],
    ['stopAgentSession with pid 1', 'stopAgentSession', [SESSION_KEY, 1, false]],
    ['stopAgentSession with a negative pid', 'stopAgentSession', [SESSION_KEY, -1, true]],
    ['stopAgentSession with force as text', 'stopAgentSession', [SESSION_KEY, 4242, 'yes']],
    ['stopAgentSession with an empty key', 'stopAgentSession', ['', 4242, false]],
    ['stopAgentSession with an object key', 'stopAgentSession', [{ key: SESSION_KEY }, 4242, false]],
    ['stopAgentSession with far too long a key', 'stopAgentSession', ['x'.repeat(5000), 4242, false]],
  ] as const)('rejects %s before it reaches a service', async (_description, method, args) => {
    const { dependencies, board, profiles, platform, ageThresholds, agent, agentPrompts, agentSessions, appUpdates } =
      fakeDependencies();
    const handlers = createInvokeHandlers(dependencies);

    await expect((handlers[method] as (...values: unknown[]) => Promise<unknown>)(...args)).rejects.toThrow(
      /^That request wasn't valid: /,
    );
    const services = [board, profiles, platform, ageThresholds, agent, agentPrompts, agentSessions, appUpdates];
    for (const spy of services.flatMap((service) => Object.values(service))) {
      if (spy !== board.snapshot) expect(spy).not.toHaveBeenCalled();
    }
  });

  it('starts an agent only from a start request with exactly a folder, a message, a task title, a project and a profile', async () => {
    const { dependencies } = fakeDependencies();
    const handlers = createInvokeHandlers(dependencies);
    const request = {
      folder: '/Users/me/proj',
      message: 'Fix it',
      taskTitle: null,
      project: null,
      profileId: null,
    };
    await handlers.startAgent(request);
    expect(dependencies.agentStarter.start).toHaveBeenCalledWith(request);
    await expect(handlers.startAgent({ ...request, extra: 1 })).rejects.toThrow(
      'exactly folder, message, profileId, project, taskTitle',
    );
    await expect(handlers.startAgent({ ...request, configDir: '/Users/me/.claude' })).rejects.toThrow(
      'exactly folder, message, profileId, project, taskTitle',
    );
    const { profileId: _profileId, ...withoutProfile } = request;
    await expect(handlers.startAgent(withoutProfile)).rejects.toThrow('exactly folder, message, profileId, project');
    await handlers.startAgent({ ...request, project: 'BSA', profileId: 'april9' });
    expect(dependencies.agentStarter.start).toHaveBeenLastCalledWith({
      ...request,
      project: 'BSA',
      profileId: 'april9',
    });
    await expect(handlers.startAgent({ ...request, profileId: '../april9' })).rejects.toThrow(/profile id/);
    await handlers.startAgent({ ...request, project: ' mboard ' });
    expect(dependencies.agentStarter.start).toHaveBeenLastCalledWith({ ...request, project: 'mboard' });
    await expect(handlers.startAgent({ ...request, project: 'a\nb' })).rejects.toThrow(/one line/);
    await expect(handlers.startAgent({ ...request, message: 'hi \u0000' })).rejects.toThrow('control characters');
    await handlers.startAgent({ ...request, taskTitle: 'Fix login' });
    expect(dependencies.agentStarter.start).toHaveBeenLastCalledWith({ ...request, taskTitle: 'Fix login' });
    await expect(handlers.startAgent({ ...request, taskTitle: 42 })).rejects.toThrow(/task title/);
  });

  it('answers a question only with a request naming the call, the question and one choice', async () => {
    const { dependencies } = fakeDependencies();
    const handlers = createInvokeHandlers(dependencies);
    const pick = { toolUseId: 'toolu_1', questionIndex: 0, choice: { kind: 'option', index: 1 } };
    await handlers.answerAgentQuestion(SESSION_KEY, pick);
    expect(dependencies.agentChat.answerQuestion).toHaveBeenCalledWith(SESSION_KEY, pick);
    await handlers.answerAgentQuestion(SESSION_KEY, { ...pick, choice: { kind: 'own', text: ' Both ' } });
    expect(dependencies.agentChat.answerQuestion).toHaveBeenLastCalledWith(SESSION_KEY, {
      ...pick,
      choice: { kind: 'own', text: 'Both' },
    });
    await expect(
      handlers.answerAgentQuestion(SESSION_KEY, { ...pick, choice: { kind: 'own', text: 'two\nlines' } }),
    ).rejects.toThrow('one line');
    await handlers.answerAgentQuestion(SESSION_KEY, { ...pick, choice: { kind: 'decline' } });
    expect(dependencies.agentChat.answerQuestion).toHaveBeenLastCalledWith(SESSION_KEY, {
      ...pick,
      choice: { kind: 'decline' },
    });
    await expect(
      handlers.answerAgentQuestion(SESSION_KEY, { ...pick, choice: { kind: 'decline', text: 'no' } }),
    ).rejects.toThrow(/decline/);
    const submit = { kind: 'submit', answers: ['Red', null] };
    await handlers.answerAgentQuestion(SESSION_KEY, { ...pick, questionIndex: 2, choice: submit });
    expect(dependencies.agentChat.answerQuestion).toHaveBeenLastCalledWith(SESSION_KEY, {
      ...pick,
      questionIndex: 2,
      choice: submit,
    });
    await expect(
      handlers.answerAgentQuestion(SESSION_KEY, { ...pick, choice: { kind: 'submit', answers: [], index: 0 } }),
    ).rejects.toThrow(/submit/);
    await expect(
      handlers.answerAgentQuestion(SESSION_KEY, { ...pick, choice: { kind: 'submit', answers: [] } }),
    ).rejects.toThrow(/answers to submit/);
    await expect(
      handlers.answerAgentQuestion(SESSION_KEY, { ...pick, choice: { kind: 'submit', answers: [3] } }),
    ).rejects.toThrow(/answer to submit/);
    await expect(
      handlers.answerAgentQuestion(SESSION_KEY, { ...pick, choice: { kind: 'option', index: -1 } }),
    ).rejects.toThrow(/whole number/);
    await handlers.answerAgentQuestion(SESSION_KEY, { ...pick, choice: { kind: 'options', indexes: [2, 0] } });
    expect(dependencies.agentChat.answerQuestion).toHaveBeenLastCalledWith(SESSION_KEY, {
      ...pick,
      choice: { kind: 'options', indexes: [0, 2] },
    });
    for (const indexes of [[], [1, 1], [-1], Array.from({ length: 9 }, (_, index) => index), 'all']) {
      await expect(
        handlers.answerAgentQuestion(SESSION_KEY, { ...pick, choice: { kind: 'options', indexes } }),
      ).rejects.toThrow(/answers? ticked|whole number/);
    }
    await expect(handlers.answerAgentQuestion(SESSION_KEY, { ...pick, extra: true })).rejects.toThrow(
      'exactly choice, questionIndex, toolUseId',
    );
  });

  it('presses a key or types into a terminal menu only with a key it allows, text and the screen shown', async () => {
    const { dependencies } = fakeDependencies();
    const handlers = createInvokeHandlers(dependencies);
    await handlers.pressAgentTerminalKey(SESSION_KEY, 'ctrl+a', 'menu');
    expect(dependencies.agentChat.pressTerminalKey).toHaveBeenCalledWith(SESSION_KEY, 'ctrl+a', 'menu');
    for (const key of ['ctrl+A', 'alt+x', 'f1', ['esc'], 7]) {
      await expect(handlers.pressAgentTerminalKey(SESSION_KEY, key, 'menu')).rejects.toThrow(/key must be/);
    }
    await expect(handlers.pressAgentTerminalKey(SESSION_KEY, 'esc', 42)).rejects.toThrow(/screen/);
    await handlers.typeIntoAgentTerminal(SESSION_KEY, 'career', 'menu');
    expect(dependencies.agentChat.typeIntoTerminal).toHaveBeenCalledWith(SESSION_KEY, 'career', 'menu');
    await expect(handlers.typeIntoAgentTerminal(SESSION_KEY, 'x'.repeat(100_000), 'menu')).rejects.toThrow(/text/);
    await expect(handlers.typeIntoAgentTerminal(SESSION_KEY, 'career')).rejects.toThrow();
  });

  it('saves a pasted picture only of a type and size the chat takes', async () => {
    const { dependencies } = fakeDependencies();
    const handlers = createInvokeHandlers(dependencies);
    const bytes = new Uint8Array([137, 80, 78, 71]);
    await expect(handlers.saveChatImage('image/png', bytes)).resolves.toBe('/tmp/mboard-chat-images/a.png');
    expect(dependencies.chatImages.save).toHaveBeenCalledWith('image/png', bytes);
    await expect(handlers.saveChatImage('application/x-sh', bytes)).rejects.toThrow('PNG, JPEG, GIF or WebP');
    await expect(handlers.saveChatImage('image/png', 'not bytes')).rejects.toThrow('bytes');
    await expect(handlers.saveChatImage('image/png', new Uint8Array())).rejects.toThrow('between');
  });

  it('watches and stops agent sessions by key', async () => {
    const { dependencies, agentSessions } = fakeDependencies();
    const handlers = createInvokeHandlers(dependencies);

    await expect(handlers.watchAgentSessions()).resolves.toBe(SESSIONS);
    await handlers.unwatchAgentSessions();
    await handlers.stopAgentSession(SESSION_KEY, 4242, false);
    await handlers.stopAgentSession(SESSION_KEY, 4242, true);

    expect(agentSessions.unwatch).toHaveBeenCalledOnce();
    expect(agentSessions.stop.mock.calls).toEqual([
      [SESSION_KEY, 4242, false],
      [SESSION_KEY, 4242, true],
    ]);
  });

  it("passes a refused stop's message through to the renderer", async () => {
    const { dependencies, agentSessions } = fakeDependencies();
    agentSessions.stop.mockRejectedValueOnce(new Error('That session has already ended.'));

    await expect(createInvokeHandlers(dependencies).stopAgentSession(SESSION_KEY, 4242, false)).rejects.toThrow(
      'That session has already ended.',
    );
  });

  it('reads and saves the agent settings and system prompt, and starts the agent with a saved prompt', async () => {
    const { dependencies, agent } = fakeDependencies();
    const handlers = createInvokeHandlers(dependencies);
    const next: AgentSettings = { columns: ['In progress', 'Done'] };

    await expect(handlers.getAgentSettings()).resolves.toEqual(DEFAULT_AGENT_SETTINGS);
    await expect(handlers.setAgentSettings(next)).resolves.toEqual(next);
    await expect(handlers.openAgent('timesheet')).resolves.toEqual({ kind: 'started', key: '/Users/me/.claude:open' });
    await expect(handlers.getAgentSystemPrompt()).resolves.toBe('Use pnpm.');
    await handlers.setAgentSystemPrompt('Bell\u0007 kept for main to strip');
    await handlers.setAgentSystemPrompt(null);

    expect(agent.saveSettings).toHaveBeenCalledWith(next);
    expect(agent.open).toHaveBeenCalledWith('timesheet');
    expect(agent.saveSystemPrompt).toHaveBeenNthCalledWith(1, 'Bell\u0007 kept for main to strip');
    expect(agent.saveSystemPrompt).toHaveBeenLastCalledWith(null);
  });

  it('passes saved prompts through to the prompt store', async () => {
    const { dependencies, agentPrompts } = fakeDependencies();
    const handlers = createInvokeHandlers(dependencies);

    await expect(handlers.getAgentPrompts()).resolves.toBe(PROMPTS);
    await expect(handlers.createAgentPrompt(DRAFT)).resolves.toBe(PROMPTS);
    await handlers.saveAgentPrompt('timesheet', DRAFT);
    await handlers.deleteAgentPrompt('standup-1');
    await handlers.selectAgentPrompt('2f1c9a8e-5b8d-4c3a-9f1e-7a6b5c4d3e2f');

    expect(agentPrompts.create).toHaveBeenCalledWith(DRAFT);
    expect(agentPrompts.save).toHaveBeenCalledWith('timesheet', DRAFT);
    expect(agentPrompts.remove).toHaveBeenCalledWith('standup-1');
    expect(agentPrompts.select).toHaveBeenCalledWith('2f1c9a8e-5b8d-4c3a-9f1e-7a6b5c4d3e2f');
  });

  it('passes profile commands through to the profiles', async () => {
    const { dependencies, profiles } = fakeDependencies();
    const handlers = createInvokeHandlers(dependencies);

    await expect(handlers.getProfiles()).resolves.toBe(PROFILES);
    await expect(handlers.switchProfile('work')).resolves.toBe(PROFILES);
    await handlers.createProfile('Personal');
    await handlers.renameProfile('2f1c9a8e-5b8d-4c3a-9f1e-7a6b5c4d3e2f', 'Home');
    await handlers.deleteProfile('default');

    expect(profiles.switchTo).toHaveBeenCalledWith('work');
    expect(profiles.create).toHaveBeenCalledWith('Personal');
    expect(profiles.rename).toHaveBeenCalledWith('2f1c9a8e-5b8d-4c3a-9f1e-7a6b5c4d3e2f', 'Home');
    expect(profiles.remove).toHaveBeenCalledWith('default');
  });

  it('passes a profile name that cannot be used back in plain words', async () => {
    const { dependencies, profiles } = fakeDependencies();
    profiles.create.mockRejectedValueOnce(new Error('There’s already a profile called “Work”.'));

    await expect(createInvokeHandlers(dependencies).createProfile('work')).rejects.toThrow(
      'There’s already a profile called “Work”.',
    );
  });

  it('passes a saved prompt that cannot be saved back in plain words', async () => {
    const { dependencies, agentPrompts } = fakeDependencies();
    agentPrompts.create.mockRejectedValueOnce(new Error('There’s already a prompt called “Standup”.'));

    await expect(createInvokeHandlers(dependencies).createAgentPrompt(DRAFT)).rejects.toThrow(
      'There’s already a prompt called “Standup”.',
    );
  });

  it('rejects agent settings without a column, in plain words, without saving', async () => {
    const { dependencies, agent } = fakeDependencies();

    await expect(
      createInvokeHandlers(dependencies).setAgentSettings({ ...DEFAULT_AGENT_SETTINGS, columns: [] }),
    ).rejects.toThrow('Choose at least one column whose tasks the agent gets.');
    expect(agent.saveSettings).not.toHaveBeenCalled();
  });

  it('reads and saves the age thresholds', async () => {
    const { dependencies, ageThresholds } = fakeDependencies();
    const handlers = createInvokeHandlers(dependencies);

    await expect(handlers.getAgeThresholds()).resolves.toEqual(THRESHOLDS);
    await expect(handlers.setAgeThresholds({ nudgeFrom: 1, stallingFrom: 2, staleFrom: 3 })).resolves.toEqual({
      nudgeFrom: 1,
      stallingFrom: 2,
      staleFrom: 3,
    });
    expect(ageThresholds.set).toHaveBeenCalledWith({ nudgeFrom: 1, stallingFrom: 2, staleFrom: 3 });
  });

  it('rejects age thresholds out of order with the reason in plain words', async () => {
    const { dependencies, ageThresholds } = fakeDependencies();

    await expect(
      createInvokeHandlers(dependencies).setAgeThresholds({ nudgeFrom: 5, stallingFrom: 4, staleFrom: 6 }),
    ).rejects.toThrow('Needs a nudge must start before Stalling, and Stalling before Stale.');
    expect(ageThresholds.set).not.toHaveBeenCalled();
  });

  it('turns file system errors into plain words without paths', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const failure = Object.assign(new Error("EACCES: permission denied, open '/Vault/Board/tasks/A.md'"), {
      code: 'EACCES',
    });
    const { dependencies, board } = fakeDependencies();
    board.addComment.mockRejectedValueOnce(failure);

    await expect(createInvokeHandlers(dependencies).addComment('tasks/A.md', 'Hi')).rejects.toThrow(
      "mboard doesn't have permission to change files in the board folder.",
    );
  });

  it('answers a cancelled folder picker without choosing anything', async () => {
    const { dependencies, setup } = fakeDependencies({ pickBoardFolder: async () => null });

    await expect(createInvokeHandlers(dependencies).chooseBoardFolder()).resolves.toEqual({ kind: 'cancelled' });
    expect(setup.choose).not.toHaveBeenCalled();
  });

  it('passes app update commands and the Settings request through', async () => {
    const { dependencies, appUpdates, settingsRequests } = fakeDependencies();
    const handlers = createInvokeHandlers(dependencies);

    await expect(handlers.getAppUpdateStatus()).resolves.toBe(UPDATE_STATUS);
    await expect(handlers.checkForAppUpdate()).resolves.toBe(UPDATE_STATUS);
    await handlers.installAppUpdate();
    await handlers.openAppUpdateReleasePage();
    await expect(handlers.takeOpenSettingsRequest()).resolves.toBe(true);

    expect(appUpdates.check).toHaveBeenCalledOnce();
    expect(appUpdates.install).toHaveBeenCalledOnce();
    expect(appUpdates.openReleasePage).toHaveBeenCalledOnce();
    expect(settingsRequests.take).toHaveBeenCalledOnce();
  });

  it('rejects an install that cannot run with its own message', async () => {
    const { dependencies, appUpdates } = fakeDependencies();
    appUpdates.install.mockRejectedValueOnce(new Error("There's no new version to install. Check for updates first."));

    await expect(createInvokeHandlers(dependencies).installAppUpdate()).rejects.toThrow(
      "There's no new version to install. Check for updates first.",
    );
  });

  it('opens the task file in Obsidian by its absolute path', async () => {
    const { dependencies } = fakeDependencies();
    await createInvokeHandlers(dependencies).openInObsidian('tasks/A.md');

    expect(dependencies.openInObsidian).toHaveBeenCalledWith('/Vault/Board/tasks/A.md');
  });

  it.each(['https://example.com/a', 'mailto:sam@example.com', 'obsidian://open?vault=Work&file=Plan'])(
    'opens the link %s outside the app',
    async (url) => {
      const { dependencies } = fakeDependencies();
      await createInvokeHandlers(dependencies).openLink(url);

      expect(dependencies.openExternal).toHaveBeenCalledWith(url);
    },
  );

  it.each(['file:///etc/passwd', 'javascript:alert(1)', 'notes/Plan.md'])(
    'refuses to open the link %o',
    async (url) => {
      const { dependencies } = fakeDependencies();

      await expect(createInvokeHandlers(dependencies).openLink(url)).rejects.toThrow(
        'mboard only opens web, mail and Obsidian links.',
      );
      expect(dependencies.openExternal).not.toHaveBeenCalled();
    },
  );

  it("opens a project's note in Obsidian by its absolute path", async () => {
    const { dependencies } = fakeDependencies();
    await createInvokeHandlers(dependencies).openProjectNote('Acme');

    expect(dependencies.openInObsidian).toHaveBeenCalledWith('/Vault/Board/projects/Acme.md');
  });
});
