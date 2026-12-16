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
  profileOfAgent,
  ProfileConfigMessage,
  agentProjectGroups,
  profileConfigProblem,
  profileProjectNames,
  projectHomeOf,
  systemPromptHint,
  sanitiseAgentStartSettings,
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
    expect(
      sanitiseAgentStartSettings({ folder: '/Users/me/Projects', claudeConfigDir: '/Users/me/.claude-work' }),
    ).toEqual({ folder: '/Users/me/Projects', claudeConfigDir: '/Users/me/.claude-work', projects: {} });
  });

  it.each([undefined, null, 'text', { folder: 'Projects', claudeConfigDir: '/a\nb' }, { folder: 42 }])(
    'reads %j as no folder and no config',
    (raw) => {
      expect(sanitiseAgentStartSettings(raw)).toEqual(DEFAULT_AGENT_START_SETTINGS);
    },
  );

  it('keeps project homes with a folder, and drops what isn’t valid', () => {
    expect(
      sanitiseAgentStartSettings({
        claudeConfigDir: null,
        projects: {
          mboard: { folder: '/Users/me/Projects/mboard', workspaceId: 'workspace-1', firstMessage: 'Dropped' },
          MBoard: { folder: '/Users/me/Other' },
          ' padded ': { folder: '/Users/me/Padded' },
          BSA: { folder: 'relative' },
          Notes: { folder: '/Users/me/Notes' },
          Drafts: { folder: null, workspaceId: 'workspace-1' },
        },
      }),
    ).toEqual({
      folder: null,
      claudeConfigDir: null,
      projects: { mboard: { folder: '/Users/me/Projects/mboard' }, Notes: { folder: '/Users/me/Notes' } },
    });
  });

  it('finds a project’s home without regard to case', () => {
    const mboard: ProjectHome = { folder: '/Users/me/mboard' };
    expect(projectHomeOf({ mboard }, 'MBoard')).toEqual(mboard);
    expect(projectHomeOf({ mboard }, 'BSA')).toBeNull();
  });
});

describe('sanitiseAgentStartSettings, from an earlier mboard’s workspaces', () => {
  const workspaces = [
    { id: 'workspace-default', name: 'Default', configDir: '/Users/me/.claude' },
    { id: 'workspace-april9', name: 'April9', configDir: '/Users/me/.claude-april9' },
    { id: 'workspace-personal', name: 'Personal', configDir: '/Users/me/.claude-personal' },
  ];
  const legacy = { configDir: '/Users/me/.claude-last', workspaces };

  it('takes the config of the workspace named like the profile, without regard to case', () => {
    expect(sanitiseAgentStartSettings(legacy, 'personal').claudeConfigDir).toBe('/Users/me/.claude-personal');
    expect(sanitiseAgentStartSettings({ ...legacy, defaultWorkspaceId: 'workspace-default' }, 'April9')).toEqual({
      folder: null,
      claudeConfigDir: '/Users/me/.claude-april9',
      projects: {},
    });
  });

  it('else takes the default workspace’s config, else the last one used', () => {
    expect(
      sanitiseAgentStartSettings({ ...legacy, defaultWorkspaceId: 'workspace-default' }, 'Work').claudeConfigDir,
    ).toBe('/Users/me/.claude');
    expect(sanitiseAgentStartSettings(legacy, 'Work').claudeConfigDir).toBe('/Users/me/.claude-last');
    expect(sanitiseAgentStartSettings({ workspaces }, null).claudeConfigDir).toBeNull();
  });

  it('passes over a named workspace without an absolute config, and matches a name with spaces around it', () => {
    const relative = [{ id: 'workspace-personal', name: ' Personal ', configDir: 'claude-personal' }, ...workspaces];
    expect(
      sanitiseAgentStartSettings({ workspaces: relative, defaultWorkspaceId: 'workspace-april9' }, 'Personal')
        .claudeConfigDir,
    ).toBe('/Users/me/.claude-april9');
    expect(sanitiseAgentStartSettings({ workspaces }, '  personal  ').claudeConfigDir).toBe(
      '/Users/me/.claude-personal',
    );
  });

  it('keeps a config chosen since, or none chosen, over the old workspaces', () => {
    expect(sanitiseAgentStartSettings({ ...legacy, claudeConfigDir: '/Users/me/.claude' }, 'Personal')).toEqual(
      expect.objectContaining({ claudeConfigDir: '/Users/me/.claude' }),
    );
    expect(sanitiseAgentStartSettings({ ...legacy, claudeConfigDir: null }, 'Personal').claudeConfigDir).toBeNull();
  });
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

describe('profileOfAgent', () => {
  const profile = (id: string, claudeConfigDir: string | null, projectFolders: string[] = []) => ({
    id,
    name: id.charAt(0).toUpperCase() + id.slice(1),
    claudeConfigDir,
    projects: Object.fromEntries(projectFolders.map((folder) => [folder.split('/').at(-1) ?? folder, { folder }])),
  });
  const april9 = profile('april9', '/Users/me/.claude-april9', ['/Users/me/April9/BSA']);
  const personal = profile('personal', '/Users/me/.claude-personal', ['/Users/me/Notes']);
  const work = profile('work', '/Users/me/.claude-april9', ['/Users/me/April9/Shop']);
  const agent = (projectFolder: string | null, configDir: string, cwd: string | null = null) => ({
    projectFolder,
    cwd,
    configDir,
  });

  it('takes the one profile whose Claude config the agent runs under, wherever it works', () => {
    expect(profileOfAgent(agent('/tmp/x', personal.claudeConfigDir ?? ''), [april9, personal], 'april9')).toEqual(
      personal,
    );
    expect(
      profileOfAgent(agent('/Users/me/April9/BSA', personal.claudeConfigDir ?? ''), [april9, personal], 'x'),
    ).toEqual(personal);
  });

  it('tags an agent under a config no profile uses with none', () => {
    expect(
      profileOfAgent(agent(null, '/Users/me/.claude'), [april9, personal, profile('new', null)], 'new'),
    ).toBeNull();
  });

  it('when profiles share a config, takes the one whose project folder holds the agent’s, deepest first', () => {
    const shop = agent('/Users/me/April9/Shop', '/Users/me/.claude-april9');
    expect(profileOfAgent(shop, [april9, work], 'april9')).toEqual(work);
    const inBsa = agent(null, '/Users/me/.claude-april9', '/Users/me/April9/BSA/src');
    expect(profileOfAgent(inBsa, [april9, work], 'work')).toEqual(april9);
    const deeper = profile('deeper', '/Users/me/.claude-april9', ['/Users/me/April9/BSA/src']);
    expect(profileOfAgent(inBsa, [april9, deeper], 'april9')).toEqual(deeper);
  });

  it('takes the active profile when two keep the same project folder', () => {
    const twin = profile('twin', '/Users/me/.claude-april9', ['/Users/me/April9/BSA']);
    const inBsa = agent('/Users/me/April9/BSA', '/Users/me/.claude-april9');
    expect(profileOfAgent(inBsa, [april9, twin], 'twin')).toEqual(twin);
    expect(profileOfAgent(inBsa, [april9, twin], 'april9')).toEqual(april9);
  });

  it('else takes the active profile when it shares the config, or none', () => {
    const elsewhere = agent('/Users/me/April9/BSA-old', '/Users/me/.claude-april9');
    expect(profileOfAgent(elsewhere, [april9, work], 'work')).toEqual(work);
    expect(profileOfAgent(elsewhere, [april9, work], 'personal')).toBeNull();
  });
});

describe('directAgentStart', () => {
  const choices = {
    configDirs: [{ path: '/Users/me/.claude-personal', label: '~/.claude-personal' }],
    claudeConfigDir: '/Users/me/.claude-personal',
    projects: { MBoard: { folder: '/Users/me/mboard' } },
  };
  const task = (project: string | null) => makeTask({ title: 'Fix it', project, description: '' });

  it('starts in the project’s folder, with the task as the first message', () => {
    expect(directAgentStart(task('mboard'), ['MBoard'], choices)).toEqual({
      folder: '/Users/me/mboard',
      message: 'Work on this task from my board.\n\nTask: Fix it\nProject: mboard',
      taskTitle: 'Fix it',
      project: 'MBoard',
      profileId: null,
    });
  });

  it.each([
    ['no project', null, choices],
    ['a project with no folder', 'Notes', choices],
    ['a profile without a Claude config', 'MBoard', { ...choices, claudeConfigDir: null }],
    ['a profile whose config mboard no longer reads', 'MBoard', { ...choices, claudeConfigDir: '/Users/me/.gone' }],
  ])('leaves %s to the New agent dialog', (_case, project, given) => {
    expect(directAgentStart(task(project), ['MBoard', 'Notes'], given)).toBeNull();
  });
});

describe('profileProjectNames', () => {
  it('names the board’s projects, then those with a kept home the board doesn’t name, ignoring case', () => {
    expect(
      profileProjectNames(['BSA', 'Shop'], { bsa: { folder: '/Users/me/BSA' }, Website: { folder: '/Users/me/Site' } }),
    ).toEqual(['BSA', 'Shop', 'Website']);
  });
});

describe('agentProjectGroups', () => {
  const april9 = { id: 'april9', name: 'April9', claudeConfigDir: null, projects: {} };
  const personal = { id: 'personal', name: 'Personal', claudeConfigDir: null, projects: {} };
  const work = { id: 'work', name: 'Work', claudeConfigDir: null, projects: {} };

  it('groups every profile’s projects under its name, in the profiles’ order, each sorted, dropping empty ones', () => {
    const groups = agentProjectGroups(
      ['mboard', 'Notes'],
      {
        profiles: [april9, personal, work],
        activeProfileId: 'personal',
        projects: { Garden: { folder: '/Users/me/Garden' } },
      },
      [
        { profileId: 'april9', projects: ['Shop', 'BSA'] },
        { profileId: 'work', projects: [] },
        { profileId: 'gone', projects: ['Old'] },
      ],
    );
    expect(groups).toEqual([
      { profileId: 'april9', name: 'April9', projects: ['BSA', 'Shop'] },
      { profileId: 'personal', name: 'Personal', projects: ['Garden', 'mboard', 'Notes'] },
    ]);
  });

  it('keeps the open board’s projects, first, when the profiles don’t list the active one', () => {
    expect(
      agentProjectGroups(['Acme'], { profiles: [april9], activeProfileId: 'default', projects: {} }, [
        { profileId: 'april9', projects: ['BSA'] },
      ]),
    ).toEqual([
      { profileId: 'default', name: '', projects: ['Acme'] },
      { profileId: 'april9', name: 'April9', projects: ['BSA'] },
    ]);
  });
});

describe('profileConfigProblem', () => {
  const configDirs = [{ path: '/Users/me/.claude-april9', label: '~/.claude-april9' }];
  const label = (configDir: string) => configDir.replace('/Users/me', '~');

  it.each([
    [null, null, ProfileConfigMessage.none],
    ['/Users/me/.claude-gone', null, ProfileConfigMessage.gone('~/.claude-gone')],
    [null, 'April9', ProfileConfigMessage.otherNone('April9')],
    ['/Users/me/.claude-gone', 'April9', ProfileConfigMessage.otherGone('April9', '~/.claude-gone')],
    ['/Users/me/.claude-april9', 'April9', null],
  ])('for config %s of profile %s says %s', (claudeConfigDir, otherProfile, problem) => {
    expect(profileConfigProblem({ claudeConfigDir, configDirs }, label, otherProfile)).toBe(problem);
  });

  it('tells the person to switch to another profile to choose its config', () => {
    expect(ProfileConfigMessage.otherNone('April9')).toBe(
      'April9 has no Claude config yet. Switch to April9 and choose one in Settings › Agent.',
    );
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
