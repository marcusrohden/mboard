import { describe, expect, it } from 'vitest';
import { agentTabLabel, configDirLabel, herdrAgentName } from './agentStart';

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

describe('agentTabLabel', () => {
  it('keeps a short folder name and cuts a long one', () => {
    expect(agentTabLabel(' mboard ')).toBe('mboard');
    expect(agentTabLabel('x'.repeat(50))).toBe(`${'x'.repeat(39)}…`);
    expect(agentTabLabel('--env')).toBe('env');
    expect(agentTabLabel('  ')).toBe('agent');
    expect(agentTabLabel('bad\u0007name')).toBe('badname');
  });
});

describe('configDirLabel', () => {
  it('shows a folder under home with ~, and any other as it is', () => {
    expect(configDirLabel('/Users/me/.claude-work', '/Users/me')).toBe('~/.claude-work');
    expect(configDirLabel('/opt/claude', '/Users/me')).toBe('/opt/claude');
    expect(configDirLabel('/Users/meyer/.claude', '/Users/me')).toBe('/Users/meyer/.claude');
  });
});
