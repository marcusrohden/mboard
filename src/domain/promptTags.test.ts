import { describe, expect, it } from 'vitest';
import {
  expandPromptTags,
  insertPromptTag,
  isTaggableProject,
  promptTagColumns,
  promptTagGroups,
  promptTagLabel,
  promptTagMeaning,
  promptTagsIn,
  promptTagToken,
  splitPromptTags,
  type PromptTag,
} from './promptTags';

const DONE: PromptTag = { kind: 'column', column: 'Done' };
const ACME: PromptTag = { kind: 'project', project: 'Acme' };
const STALE: PromptTag = { kind: 'age', age: 'stale' };
const OVERDUE: PromptTag = { kind: 'due', due: 'overdue' };

describe('prompt tags', () => {
  it('writes each tag as a token of its kind and label', () => {
    expect(promptTagToken(DONE)).toBe('{{column:Done}}');
    expect(promptTagToken(ACME)).toBe('{{project:Acme}}');
    expect(promptTagToken({ kind: 'age', age: 'notStale' })).toBe('{{age:Not stale}}');
    expect(promptTagToken({ kind: 'due', due: 'thisWeek' })).toBe('{{due:Due this week}}');
  });

  it('splits a prompt into text and the tags it recognises, ignoring case and spacing', () => {
    expect(splitPromptTags('All {{ AGE : stale }} work in {{column:in progress}}.')).toEqual([
      { type: 'text', text: 'All ' },
      { type: 'tag', tag: STALE, source: '{{ AGE : stale }}' },
      { type: 'text', text: ' work in ' },
      { type: 'tag', tag: { kind: 'column', column: 'In progress' }, source: '{{column:in progress}}' },
      { type: 'text', text: '.' },
    ]);
  });

  it.each([
    ['an unknown kind', '{{status:Done}}'],
    ['an unknown column', '{{column:Blocked}}'],
    ['an unknown age', '{{age:Ancient}}'],
    ['the Any due filter', '{{due:Any}}'],
    ['an empty project', '{{project:  }}'],
    ['a template variable', 'Hello {{name}}'],
    ['JSON', '{"a": {"b": 1}}'],
    ['a token over two lines', '{{project:Ac\nme}}'],
    ['single braces', '{column:Done}'],
  ])('leaves %s as plain text', (_case, text) => {
    expect(splitPromptTags(text)).toEqual([{ type: 'text', text }]);
    expect(expandPromptTags(text)).toBe(text);
  });

  it('keeps a project as typed, with its spaces collapsed', () => {
    expect(promptTagsIn('{{project:  Acme   Corp }}')).toEqual([{ kind: 'project', project: 'Acme Corp' }]);
  });

  it('lists the tags a prompt holds once each, in the order they first appear', () => {
    expect(promptTagsIn('{{due:overdue}} {{column:Done}} {{column:done}} {{project:acme}} {{project:Acme}}')).toEqual([
      OVERDUE,
      DONE,
      { kind: 'project', project: 'acme' },
    ]);
  });

  it('expands every tag to its label for the agent', () => {
    expect(expandPromptTags('Filter all {{age:stale}} items from {{project:Acme}} that are {{column:DONE}}')).toBe(
      'Filter all Stale items from Acme that are Done',
    );
  });

  it('finds the columns the prompt tags', () => {
    expect(promptTagColumns('{{column:Done}} {{project:Acme}} {{column:To do}} {{column:done}}')).toEqual([
      'Done',
      'To do',
    ]);
  });

  it('says what each tag means in terms of the facts listed with each task', () => {
    const today = '2026-12-03';
    expect(promptTagMeaning(DONE, today)).toBe('Done: a task whose Column is Done');
    expect(promptTagMeaning(ACME, today)).toBe('Acme: a task under the project heading “Acme”');
    expect(promptTagMeaning(STALE, today)).toBe('Stale: a task whose Age is Needs a nudge, Stalling or Stale');
    expect(promptTagMeaning({ kind: 'age', age: 'notStale' }, today)).toBe('Not stale: a task whose Age is On track');
    expect(promptTagMeaning(OVERDUE, today)).toBe('Overdue: a task with a Due date before 2026-12-03');
    expect(promptTagMeaning({ kind: 'due', due: 'today' }, today)).toBe(
      'Due today: a task with a Due date of 2026-12-03',
    );
    expect(promptTagMeaning({ kind: 'due', due: 'none' }, today)).toBe('No due date: a task with no Due date');
  });

  it('gives this week as today to Sunday', () => {
    const thisWeek: PromptTag = { kind: 'due', due: 'thisWeek' };
    expect(promptTagMeaning(thisWeek, '2026-12-03')).toBe(
      'Due this week: a task with a Due date from 2026-12-03 to 2026-12-06',
    );
    expect(promptTagMeaning(thisWeek, '2026-12-06')).toBe(
      'Due this week: a task with a Due date from 2026-12-06 to 2026-12-06',
    );
  });

  it('offers every column, every project that fits in a token from A to Z, the ages and the due dates', () => {
    const groups = promptTagGroups(['beta', 'Acme', 'Odd {name}', 'beta']);
    expect(groups.map((group) => [group.kind, group.tags.map(promptTagLabel)])).toEqual([
      ['column', ['To do', 'In progress', 'Internal', 'With client', 'Done']],
      ['project', ['Acme', 'beta']],
      ['age', ['Stale', 'Not stale']],
      ['due', ['Overdue', 'Due today', 'Due this week', 'No due date']],
    ]);
    expect(isTaggableProject('Odd {name}')).toBe(false);
  });

  it.each<[string, string, number, number, string, number]>([
    ['into empty text', '', 0, 0, '{{column:Done}} ', 16],
    ['at the start', 'tasks', 0, 0, '{{column:Done}} tasks', 16],
    ['after a word', 'All', 3, 3, 'All {{column:Done}} ', 20],
    ['between words', 'All  tasks', 4, 4, 'All {{column:Done}} tasks', 19],
    ['before punctuation', 'In .', 3, 3, 'In {{column:Done}}.', 18],
    ['inside a word', 'Alltasks', 3, 3, 'All {{column:Done}} tasks', 20],
    ['over a selection', 'All old tasks', 4, 7, 'All {{column:Done}} tasks', 19],
    ['past the end of the text', 'All', 9, 9, 'All {{column:Done}} ', 20],
  ])('inserts a tag %s, with the spaces it needs', (_case, text, start, end, expected, caret) => {
    expect(insertPromptTag(text, start, end, DONE)).toEqual({ text: expected, caret });
  });
});
