import { describe, expect, it } from 'vitest';
import {
  MAX_SLASH_MATCHES,
  matchSlashCommands,
  slashCommandOf,
  slashQueryOf,
  uniqueSlashCommands,
  type SlashCommand,
} from './slashCommands';

const command = (name: string): SlashCommand => ({ name, kind: 'skill', description: null, argumentHint: null });

describe('slashCommandOf', () => {
  it('names a skill by its frontmatter, else its folder, and keeps its description and argument hint', () => {
    const skill = '---\nname: tdd\ndescription: >\n  Test-driven\n  development.\nargument-hint: <feature>\n---\n# TDD';
    expect(slashCommandOf('skill', 'folder', skill)).toEqual({
      name: 'tdd',
      kind: 'skill',
      description: 'Test-driven development.',
      argumentHint: '<feature>',
    });
    expect(slashCommandOf('skill', 'grilling', '# Grill me\n\nAsk hard questions.', 'mattpocock')?.name).toBe(
      'mattpocock:grilling',
    );
  });

  it('names a command by its file, describing it by its first line when it has no description', () => {
    expect(slashCommandOf('command', 'review', '---\nname: ignored\n---\n\n## Review the branch\nmore')).toEqual({
      name: 'review',
      kind: 'command',
      description: 'Review the branch',
      argumentHint: null,
    });
  });

  it('leaves out what isn’t for the person to run, and names Claude Code wouldn’t take', () => {
    expect(slashCommandOf('skill', 'x', '---\nuser-invocable: false\n---\nbody')).toBeNull();
    expect(slashCommandOf('command', 'has space', 'body')).toBeNull();
    expect(slashCommandOf('command', '../escape', 'body')).toBeNull();
  });

  it('cuts a long description short and reads broken frontmatter as none', () => {
    const long = `---\ndescription: ${'word '.repeat(100)}\n---`;
    expect(slashCommandOf('skill', 'long', long)?.description?.length).toBeLessThanOrEqual(300);
    expect(slashCommandOf('skill', 'broken', '---\nname: [unclosed\n---\nFirst line')).toMatchObject({
      name: 'broken',
      description: 'First line',
    });
  });
});

describe('uniqueSlashCommands', () => {
  it('keeps the first of each name and sorts by name', () => {
    const project = { ...command('review'), description: 'project' };
    expect(uniqueSlashCommands([command('tdd'), project, { ...command('review'), description: 'own' }])).toEqual([
      project,
      command('tdd'),
    ]);
  });
});

describe('slashQueryOf', () => {
  it('reads the name being typed after a slash, until anything else is typed', () => {
    expect(slashQueryOf('/')).toBe('');
    expect(slashQueryOf('/gri')).toBe('gri');
    expect(slashQueryOf('/plugin:sk')).toBe('plugin:sk');
    expect(slashQueryOf('/grilling ')).toBeNull();
    expect(slashQueryOf('hello /x')).toBeNull();
    expect(slashQueryOf('/usr/bin')).toBeNull();
  });
});

describe('matchSlashCommands', () => {
  const commands = ['code-review', 'grilling', 'mattpocock-skills:grilling', 'review'].map(command);

  it('lists names starting with the query first, then those containing it, case ignored', () => {
    expect(matchSlashCommands(commands, 'REV').map(({ name }) => name)).toEqual(['review', 'code-review']);
    expect(matchSlashCommands(commands, 'grill').map(({ name }) => name)).toEqual([
      'grilling',
      'mattpocock-skills:grilling',
    ]);
    expect(matchSlashCommands(commands, '')).toHaveLength(4);
  });

  it('shows at most fifty', () => {
    const many = Array.from({ length: 80 }, (_, index) => command(`skill-${index}`));
    expect(matchSlashCommands(many, 'skill')).toHaveLength(MAX_SLASH_MATCHES);
  });
});
