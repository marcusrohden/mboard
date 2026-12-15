import { describe, expect, it } from 'vitest';
import { MAX_CHAT_MESSAGE_LENGTH, hasControlCharacters } from './agentChat';
import {
  DEFAULT_AGENT_START_SETTINGS,
  agentWorkspaceLabel,
  canStartAgentFor,
  configDirLabel,
  herdrAgentName,
  offeredAgentMessage,
  projectHomeOf,
  projectsByWorkspace,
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
  it('offers nothing for an agent with no project, or a project with no first message', () => {
    expect(offeredAgentMessage(null, null)).toBe('');
    expect(offeredAgentMessage(null, '  \n ')).toBe('');
  });

  it('offers the project’s first message as it was written', () => {
    expect(offeredAgentMessage(null, 'Read the README first.\nThen wait.')).toBe('Read the README first.\nThen wait.');
  });

  it('adds the task’s title, project and description after the project’s first message', () => {
    const task = makeTask({ title: 'Fix login', project: 'Acme', description: 'Users get logged out.' });
    const message = offeredAgentMessage(task, 'Use pnpm.');
    expect(message.startsWith('Use pnpm.\n\nThen work on this task from my board.')).toBe(true);
    expect(message).toContain('Task: Fix login');
    expect(message).toContain('Project: Acme');
    expect(message).toContain('Users get logged out.');
  });

  it('starts with the task for a project without a first message', () => {
    const message = offeredAgentMessage(makeTask({ title: 'Tidy up', project: null, description: '  ' }), null);
    expect(message).toBe('Work on this task from my board.\n\nTask: Tidy up');
  });

  it('drops control characters and fits the chat’s length limit, so the message can be sent as it is', () => {
    const task = makeTask({ title: 'Big\u0007 one', description: `${'x'.repeat(MAX_CHAT_MESSAGE_LENGTH)}` });
    const message = offeredAgentMessage(task, null);
    expect(hasControlCharacters(message)).toBe(false);
    expect(message.length).toBeLessThanOrEqual(MAX_CHAT_MESSAGE_LENGTH);
    expect(message).toContain('Task: Big one');
  });
});

describe('projectsByWorkspace', () => {
  const workspaces = [
    { id: 'workspace-april9', name: 'April9', configDir: '/Users/me/.claude-april9' },
    { id: 'workspace-personal', name: 'Personal', configDir: '/Users/me/.claude-personal' },
    { id: 'workspace-empty', name: 'Empty', configDir: '/Users/me/.claude' },
  ];
  const home = (workspaceId: string | null): ProjectHome => ({ folder: null, workspaceId, firstMessage: null });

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
          mboard: { folder: '/Users/me/Projects/mboard', workspaceId: 'workspace-1', firstMessage: 'Hi\u0007 there' },
          MBoard: { folder: '/Users/me/Other', workspaceId: null },
          ' padded ': { folder: '/Users/me/Padded', workspaceId: null },
          BSA: { folder: 'relative', workspaceId: 'workspace-9' },
          Notes: { folder: '/Users/me/Notes', workspaceId: null, firstMessage: '   ' },
          Drafts: { folder: null, workspaceId: null, firstMessage: 'Only a message' },
          Long: { folder: null, workspaceId: null, firstMessage: 'x'.repeat(MAX_CHAT_MESSAGE_LENGTH + 5) },
          Odd: { folder: null, workspaceId: null, firstMessage: 42 },
        },
      }),
    ).toEqual({
      folder: '/Users/me/Projects',
      configDir: null,
      workspaces: [{ id: 'workspace-1', name: 'Personal', configDir: '/Users/me/.claude-personal' }],
      projects: {
        mboard: { folder: '/Users/me/Projects/mboard', workspaceId: 'workspace-1', firstMessage: 'Hi there' },
        Notes: { folder: '/Users/me/Notes', workspaceId: null, firstMessage: null },
        Drafts: { folder: null, workspaceId: null, firstMessage: 'Only a message' },
        Long: { folder: null, workspaceId: null, firstMessage: 'x'.repeat(MAX_CHAT_MESSAGE_LENGTH) },
      },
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
    const mboard: ProjectHome = { folder: '/Users/me/mboard', workspaceId: null, firstMessage: null };
    expect(projectHomeOf({ mboard }, 'MBoard')).toEqual(mboard);
    expect(projectHomeOf({ mboard }, 'BSA')).toBeNull();
  });
});
