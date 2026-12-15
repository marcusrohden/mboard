import { describe, expect, it } from 'vitest';
import { MAX_CHAT_MESSAGE_LENGTH, hasControlCharacters } from './agentChat';
import {
  DEFAULT_AGENT_START_SETTINGS,
  agentWorkspaceLabel,
  canStartAgentFor,
  agentSystemPrompt,
  configDirLabel,
  directAgentStart,
  herdrAgentName,
  offeredAgentMessage,
  projectHomeOf,
  projectWorkspaceId,
  projectsByWorkspace,
  systemPromptHint,
  workspaceOfAgent,
  sanitiseAgentStartSettings,
  suggestedWorkspaces,
  type ProjectHome,
} from './agentStart';
import { makeTask } from './testHelpers';

describe('herdrAgentName', () => {
  it.each([
    ['mboard', 'ab12', 'mboard-ab12'],
    ['My Project (v2)', 'zz99', 'my-project-v2-zz99'],
    ['2024 budget', 'q1w2', 'budget-q1w2'],
    ['___', 'abcd', 'agent-abcd'],
    ['日本語', 'abcd', 'agent-abcd'],
    ['a'.repeat(60), 'abcd', `${'a'.repeat(27)}-abcd`],
  ])('names an agent in %j as Herdr allows', (folder, suffix, expected) => {
    const name = herdrAgentName(folder, suffix);
    expect(name).toBe(expected);
    expect(name).toMatch(/^[a-z][a-z0-9_-]{0,31}$/);
  });
});

describe('agentWorkspaceLabel', () => {
  it('keeps a short folder name and cuts a long one', () => {
    expect(agentWorkspaceLabel(' mboard ')).toBe('mboard');
    expect(agentWorkspaceLabel('x'.repeat(50))).toBe(`${'x'.repeat(39)}…`);
    expect(agentWorkspaceLabel('--env')).toBe('env');
    expect(agentWorkspaceLabel('  ')).toBe('agent');
    expect(agentWorkspaceLabel('bad\u0007name')).toBe('badname');
  });
});

describe('configDirLabel', () => {
  it('shows a folder under home with ~, and any other as it is', () => {
    expect(configDirLabel('/Users/me/.claude-work', '/Users/me')).toBe('~/.claude-work');
    expect(configDirLabel('/opt/claude', '/Users/me')).toBe('/opt/claude');
    expect(configDirLabel('/Users/meyer/.claude', '/Users/me')).toBe('/Users/meyer/.claude');
  });
});

describe('sanitiseAgentStartSettings', () => {
  it('keeps absolute folders on one line', () => {
    expect(sanitiseAgentStartSettings({ folder: '/Users/me/Projects', configDir: '/Users/me/.claude-work' })).toEqual({
      folder: '/Users/me/Projects',
      configDir: '/Users/me/.claude-work',
      workspaces: null,
      projects: {},
      defaultWorkspaceId: null,
    });
  });

  it.each([undefined, null, 'text', { folder: 'Projects', configDir: '/a\nb' }, { folder: 42 }])(
    'reads %j as no folder and no config',
    (raw) => {
      expect(sanitiseAgentStartSettings(raw)).toEqual(DEFAULT_AGENT_START_SETTINGS);
    },
  );
});

describe('offeredAgentMessage', () => {
  it('offers nothing for an agent on its own', () => {
    expect(offeredAgentMessage(null)).toBe('');
  });

  it('offers the task’s title, project and description', () => {
    const task = makeTask({ title: 'Fix login', project: 'Acme', description: 'Users get logged out.' });
    expect(offeredAgentMessage(task)).toBe(
      'Work on this task from my board.\n\nTask: Fix login\nProject: Acme\n\nUsers get logged out.',
    );
  });

  it('leaves out a blank description and a missing project', () => {
    const message = offeredAgentMessage(makeTask({ title: 'Tidy up', project: null, description: '  ' }));
    expect(message).toBe('Work on this task from my board.\n\nTask: Tidy up');
  });

  it('drops control characters and fits the chat’s length limit, so the message can be sent as it is', () => {
    const task = makeTask({ title: 'Big\u0007 one', description: `${'x'.repeat(MAX_CHAT_MESSAGE_LENGTH)}` });
    const message = offeredAgentMessage(task);
    expect(hasControlCharacters(message)).toBe(false);
    expect(message.length).toBeLessThanOrEqual(MAX_CHAT_MESSAGE_LENGTH);
    expect(message).toContain('Task: Big one');
  });
});

describe('agentSystemPrompt and systemPromptHint', () => {
  it('keeps a prompt as written, without control characters, cut to its limit', () => {
    expect(agentSystemPrompt('Use pnpm.\n\tNever push.\u0007')).toBe('Use pnpm.\n\tNever push.');
    expect(agentSystemPrompt('x'.repeat(MAX_CHAT_MESSAGE_LENGTH + 3))).toHaveLength(MAX_CHAT_MESSAGE_LENGTH);
  });

  it.each([null, undefined, 42, '', '  \n '])('keeps %j as none', (raw) => {
    expect(agentSystemPrompt(raw)).toBeNull();
  });

  it('hints at a prompt on one line, cut with an ellipsis', () => {
    expect(systemPromptHint('  Use pnpm.\n\nNever   push. ')).toBe('Use pnpm. Never push.');
    const hint = systemPromptHint(`${'word '.repeat(60)}end`);
    expect(hint?.length).toBeLessThanOrEqual(160);
    expect(hint?.endsWith('…')).toBe(true);
    expect(systemPromptHint(' \n ')).toBeNull();
  });
});

describe('default workspace', () => {
  const workspaces = [
    { id: 'workspace-april9', name: 'April9', configDir: '/Users/me/.claude-april9' },
    { id: 'workspace-personal', name: 'Personal', configDir: '/Users/me/.claude-personal' },
  ];

  it('is the workspace of a project without one of its own, or without a home at all', () => {
    const homes = {
      BSA: { folder: '/Users/me/BSA', workspaceId: 'workspace-april9' },
      Notes: { folder: '/Users/me/Notes', workspaceId: null },
    };
    expect(projectWorkspaceId(homes, 'bsa', 'workspace-personal')).toBe('workspace-april9');
    expect(projectWorkspaceId(homes, 'Notes', 'workspace-personal')).toBe('workspace-personal');
    expect(projectWorkspaceId(homes, 'PokeSwap App', 'workspace-personal')).toBe('workspace-personal');
    expect(projectWorkspaceId(homes, 'PokeSwap App', null)).toBeNull();
  });

  it('groups projects without a workspace of their own under the default one', () => {
    const groups = projectsByWorkspace(
      ['MBoard', 'PokeSwap App', 'BSA'],
      { BSA: { folder: null, workspaceId: 'workspace-april9' } },
      workspaces,
      'workspace-personal',
    );
    expect(groups.map((group) => [group.workspace?.name ?? null, group.projects])).toEqual([
      ['April9', ['BSA']],
      ['Personal', ['MBoard', 'PokeSwap App']],
    ]);
  });

  it('is kept only while it names a workspace the profile keeps', () => {
    const raw = { workspaces, defaultWorkspaceId: 'workspace-personal' };
    expect(sanitiseAgentStartSettings(raw).defaultWorkspaceId).toBe('workspace-personal');
    expect(sanitiseAgentStartSettings({ ...raw, defaultWorkspaceId: 'workspace-gone' }).defaultWorkspaceId).toBeNull();
    expect(sanitiseAgentStartSettings({ defaultWorkspaceId: 'workspace-personal' }).defaultWorkspaceId).toBeNull();
  });
});

describe('workspaceOfAgent', () => {
  const april9 = { id: 'workspace-april9', name: 'April9', configDir: '/Users/me/.claude-april9' };
  const personal = { id: 'workspace-personal', name: 'Personal', configDir: '/Users/me/.claude-personal' };
  const work = { id: 'workspace-work', name: 'Work', configDir: '/Users/me/.claude-april9' };
  const homes = {
    BSA: { folder: '/Users/me/April9/BSA', workspaceId: 'workspace-april9' },
    Shop: { folder: '/Users/me/April9/Shop', workspaceId: 'workspace-work' },
    Notes: { folder: '/Users/me/Notes', workspaceId: null },
  };
  const agent = (projectFolder: string | null, configDir: string, cwd: string | null = null) => ({
    projectFolder,
    cwd,
    configDir,
  });

  it('takes the workspace of the project whose folder the agent works in', () => {
    expect(workspaceOfAgent(agent('/Users/me/April9/Shop', april9.configDir), homes, [april9, work])).toEqual(work);
    expect(workspaceOfAgent(agent(null, april9.configDir, '/Users/me/April9/BSA/src'), homes, [april9, work])).toEqual(
      april9,
    );
  });

  it('takes the default workspace for a project folder without one of its own', () => {
    expect(
      workspaceOfAgent(agent('/Users/me/Notes', personal.configDir), homes, [april9, personal], 'workspace-personal'),
    ).toEqual(personal);
  });

  it('ignores a project’s workspace when the agent runs under another config folder', () => {
    expect(workspaceOfAgent(agent('/Users/me/April9/BSA', personal.configDir), homes, [april9, personal])).toEqual(
      personal,
    );
  });

  it('falls back to the one workspace using the agent’s config folder, or the default when two share it', () => {
    expect(workspaceOfAgent(agent('/tmp/x', personal.configDir), homes, [april9, personal])).toEqual(personal);
    expect(workspaceOfAgent(agent('/tmp/x', april9.configDir), homes, [april9, work])).toBeNull();
    expect(workspaceOfAgent(agent('/tmp/x', april9.configDir), homes, [april9, work], 'workspace-work')).toEqual(work);
    expect(workspaceOfAgent(agent(null, '/Users/me/.claude'), homes, [april9, personal])).toBeNull();
  });

  it('doesn’t take a folder that only starts with a project’s folder’s name', () => {
    expect(workspaceOfAgent(agent('/Users/me/April9/BSA-old', april9.configDir), homes, [april9, work])).toBeNull();
  });
});

describe('directAgentStart', () => {
  const choices = {
    configDirs: [{ path: '/Users/me/.claude-personal', label: '~/.claude-personal' }],
    workspaces: [
      { id: 'workspace-personal', name: 'Personal', configDir: '/Users/me/.claude-personal' },
      { id: 'workspace-gone', name: 'Gone', configDir: '/Users/me/.claude-gone' },
    ],
    projects: {
      MBoard: { folder: '/Users/me/mboard', workspaceId: 'workspace-personal' },
      Shop: { folder: '/Users/me/shop', workspaceId: null },
      Old: { folder: '/Users/me/old', workspaceId: 'workspace-gone' },
      Drafts: { folder: null, workspaceId: 'workspace-personal' },
    },
    defaultWorkspaceId: null,
  };
  const task = (project: string | null) => makeTask({ title: 'Fix it', project, description: '' });

  it('starts in the project’s folder under its workspace, with the task as the first message', () => {
    expect(directAgentStart(task('mboard'), ['MBoard'], choices)).toEqual({
      folder: '/Users/me/mboard',
      configDir: '/Users/me/.claude-personal',
      message: 'Work on this task from my board.\n\nTask: Fix it\nProject: mboard',
      taskTitle: 'Fix it',
      project: 'MBoard',
    });
  });

  it('uses the default workspace for a project without its own', () => {
    expect(directAgentStart(task('Shop'), ['Shop'], { ...choices, defaultWorkspaceId: 'workspace-personal' })).toEqual(
      expect.objectContaining({ folder: '/Users/me/shop', configDir: '/Users/me/.claude-personal', project: 'Shop' }),
    );
  });

  it.each([
    ['no project', null],
    ['a project without a workspace', 'Shop'],
    ['a project without a folder', 'Drafts'],
    ['a workspace whose config mboard no longer reads', 'Old'],
    ['a project with no home', 'Notes'],
  ])('leaves %s to the New agent dialog', (_case, project) => {
    expect(directAgentStart(task(project), ['MBoard', 'Shop', 'Old', 'Drafts', 'Notes'], choices)).toBeNull();
  });
});

describe('projectsByWorkspace', () => {
  const workspaces = [
    { id: 'workspace-april9', name: 'April9', configDir: '/Users/me/.claude-april9' },
    { id: 'workspace-personal', name: 'Personal', configDir: '/Users/me/.claude-personal' },
    { id: 'workspace-empty', name: 'Empty', configDir: '/Users/me/.claude' },
  ];
  const home = (workspaceId: string | null): ProjectHome => ({ folder: null, workspaceId });

  it('groups projects by workspace in the workspaces’ order, sorted, then those without one, leaving out empty groups', () => {
    const groups = projectsByWorkspace(
      ['mboard', 'BSA', 'Notes', 'Acme', 'Old'],
      {
        MBOARD: home('workspace-personal'),
        BSA: home('workspace-april9'),
        Acme: home('workspace-april9'),
        Old: home('workspace-gone'),
      },
      workspaces,
    );
    expect(groups.map((group) => [group.workspace?.name ?? null, group.projects])).toEqual([
      ['April9', ['Acme', 'BSA']],
      ['Personal', ['mboard']],
      [null, ['Notes', 'Old']],
    ]);
  });

  it('gives no groups for no projects', () => {
    expect(projectsByWorkspace([], {}, workspaces)).toEqual([]);
  });
});

describe('canStartAgentFor', () => {
  it.each([
    ['To do', false, true],
    ['In progress', false, true],
    ['Internal', false, true],
    ['With client', false, true],
    ['Done', false, false],
    ['To do', true, false],
  ] as const)('a task in %s, archived %s, can get an agent: %s', (status, isArchived, expected) => {
    expect(canStartAgentFor(makeTask({ status, isArchived }))).toBe(expected);
  });
});

describe('sanitiseAgentStartSettings, with workspaces and project homes', () => {
  it('keeps valid workspaces and homes, and drops what isn’t valid', () => {
    expect(
      sanitiseAgentStartSettings({
        folder: '/Users/me/Projects',
        workspaces: [
          { id: 'workspace-1', name: ' Personal ', configDir: '/Users/me/.claude-personal' },
          { id: 'workspace-1', name: 'Again', configDir: '/Users/me/.claude' },
          { id: 'Bad Id', name: 'X', configDir: '/Users/me/.claude' },
          { id: 'workspace-3', name: '', configDir: '/Users/me/.claude' },
          { id: 'workspace-4', name: 'Relative', configDir: 'claude' },
        ],
        projects: {
          mboard: { folder: '/Users/me/Projects/mboard', workspaceId: 'workspace-1', firstMessage: 'Dropped' },
          MBoard: { folder: '/Users/me/Other', workspaceId: null },
          ' padded ': { folder: '/Users/me/Padded', workspaceId: null },
          BSA: { folder: 'relative', workspaceId: 'workspace-9' },
          Notes: { folder: '/Users/me/Notes', workspaceId: null },
          Drafts: { folder: null, workspaceId: null, firstMessage: 'Only a message, which is no longer kept' },
        },
      }),
    ).toEqual({
      folder: '/Users/me/Projects',
      configDir: null,
      workspaces: [{ id: 'workspace-1', name: 'Personal', configDir: '/Users/me/.claude-personal' }],
      projects: {
        mboard: { folder: '/Users/me/Projects/mboard', workspaceId: 'workspace-1' },
        Notes: { folder: '/Users/me/Notes', workspaceId: null },
      },
      defaultWorkspaceId: null,
    });
  });

  it('reads no workspaces as none set yet, so mboard suggests one for each config folder', () => {
    expect(sanitiseAgentStartSettings({}).workspaces).toBeNull();
    expect(
      suggestedWorkspaces(['/Users/me/.claude', '/Users/me/.claude-personal', '/Users/me/.claude-april9']),
    ).toEqual([
      { id: 'workspace-default', name: 'Default', configDir: '/Users/me/.claude' },
      { id: 'workspace-personal', name: 'Personal', configDir: '/Users/me/.claude-personal' },
      { id: 'workspace-april9', name: 'April9', configDir: '/Users/me/.claude-april9' },
    ]);
    expect(suggestedWorkspaces(['/Users/me/.claude', '/Users/me/.claude-default']).map((each) => each.name)).toEqual([
      'Default',
      'Default 2',
    ]);
  });

  it('finds a project’s home without regard to case', () => {
    const mboard: ProjectHome = { folder: '/Users/me/mboard', workspaceId: null };
    expect(projectHomeOf({ mboard }, 'MBoard')).toEqual(mboard);
    expect(projectHomeOf({ mboard }, 'BSA')).toBeNull();
  });
});
