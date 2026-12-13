import { describe, expect, it } from 'vitest';
import { MAX_CHAT_MESSAGE_LENGTH, hasControlCharacters } from './agentChat';
import {
  DEFAULT_AGENT_START_SETTINGS,
  agentWorkspaceLabel,
  canStartAgentFor,
  configDirLabel,
  firstAgentMessage,
  herdrAgentName,
  sanitiseAgentStartSettings,
  taskAgentMessage,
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
    });
  });

  it.each([undefined, null, 'text', { folder: 'Projects', configDir: '/a\nb' }, { folder: 42 }])(
    'reads %j as no folder and no config',
    (raw) => {
      expect(sanitiseAgentStartSettings(raw)).toEqual(DEFAULT_AGENT_START_SETTINGS);
    },
  );
});

describe('firstAgentMessage', () => {
  it('asks the agent to find the project in the default folder and work from its root', () => {
    const message = firstAgentMessage('/Users/me/Projects');
    expect(message).toContain('Ask me which project folder');
    expect(message).toContain('/Users/me/Projects');
    expect(message).toContain("cd into the project's root folder");
  });

  it('asks without naming a folder when there is no default one', () => {
    expect(firstAgentMessage(null)).not.toContain(' in /');
  });
});

describe('taskAgentMessage', () => {
  it('adds the task’s title, project and description after the project question', () => {
    const task = makeTask({ title: 'Fix login', project: 'Acme', description: 'Users get logged out.' });
    const message = taskAgentMessage(task, '/Users/me/Projects');
    expect(message.startsWith(firstAgentMessage('/Users/me/Projects'))).toBe(true);
    expect(message).toContain('Task: Fix login');
    expect(message).toContain('Project: Acme');
    expect(message).toContain('Users get logged out.');
  });

  it('leaves out a project and description the task has none of', () => {
    const message = taskAgentMessage(makeTask({ title: 'Tidy up', project: null, description: '  ' }), null);
    expect(message).not.toContain('Project:');
    expect(message.trimEnd().endsWith('Task: Tidy up')).toBe(true);
  });

  it('drops control characters and fits the chat’s length limit, so the message can be sent as it is', () => {
    const task = makeTask({ title: 'Big\u0007 one', description: `${'x'.repeat(MAX_CHAT_MESSAGE_LENGTH)}` });
    const message = taskAgentMessage(task, null);
    expect(hasControlCharacters(message)).toBe(false);
    expect(message.length).toBeLessThanOrEqual(MAX_CHAT_MESSAGE_LENGTH);
    expect(message).toContain('Task: Big one');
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
