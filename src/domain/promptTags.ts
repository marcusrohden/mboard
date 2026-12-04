import { COLUMNS, matchStatus, type LocalDate, type Status } from './model';
import { normaliseProject } from './projects';
import { DUE_FILTER_LABELS, DUE_FILTERS, type DueFilter } from './search';
import { tierName } from './staleness';
import { endOfWeek } from './time';

/** What a prompt tag names: a column, a project, an age or a due date. */
export const PROMPT_TAG_KINDS = ['column', 'project', 'age', 'due'] as const;

export type PromptTagKind = (typeof PROMPT_TAG_KINDS)[number];

/** Stale is amber or worse, as the header's Stale only filter judges it; Not stale is On track. */
export type AgeTag = 'stale' | 'notStale';

export const AGE_TAGS: readonly AgeTag[] = ['stale', 'notStale'];

export const AGE_TAG_LABELS: Readonly<Record<AgeTag, string>> = { stale: 'Stale', notStale: 'Not stale' };

/** The due tags: the header's Due filter choices other than Any, with the same words. */
export type DueTag = Exclude<DueFilter, 'any'>;

export const DUE_TAGS: readonly DueTag[] = DUE_FILTERS.filter((filter): filter is DueTag => filter !== 'any');

/**
 * A word in a saved prompt that names something on the board (ADR 0021). It is kept in the prompt's text as a
 * token such as `{{column:Done}}`, and the agent reads it as its label, `Done`, with what it means.
 */
export type PromptTag =
  | { kind: 'column'; column: Status }
  | { kind: 'project'; project: string }
  | { kind: 'age'; age: AgeTag }
  | { kind: 'due'; due: DueTag };

/** A run of a prompt's text: plain text, or a tag with the token it was written as. */
export type PromptSegment = { type: 'text'; text: string } | { type: 'tag'; tag: PromptTag; source: string };

/** The tags one kind offers, in the order the Open agent dialog lists them. */
export interface PromptTagGroup {
  kind: PromptTagKind;
  tags: PromptTag[];
}

const TOKEN = /\{\{[ \t]*(column|project|age|due)[ \t]*:([^{}\n]*)\}\}/gi;

function sameText(a: string, b: string): boolean {
  return a.localeCompare(b, undefined, { sensitivity: 'base' }) === 0;
}

function labelled<T extends string>(labels: Readonly<Record<T, string>>, raw: string): T | null {
  const entry = Object.entries<string>(labels).find(([, label]) => sameText(label, raw));
  return entry === undefined ? null : (entry[0] as T);
}

/** Whether a project's name can be written inside a tag's token, which ends at the first brace. */
export function isTaggableProject(project: string): boolean {
  return !/[{}]/.test(project);
}

function readTag(kind: string, rawValue: string): PromptTag | null {
  const value = rawValue.replace(/\s+/g, ' ').trim();
  switch (kind.toLowerCase()) {
    case 'column': {
      const column = matchStatus(value);
      return column === null ? null : { kind: 'column', column };
    }
    case 'project': {
      const project = normaliseProject(value);
      return project === null ? null : { kind: 'project', project };
    }
    case 'age': {
      const age = labelled(AGE_TAG_LABELS, value);
      return age === null ? null : { kind: 'age', age };
    }
    case 'due': {
      const due = labelled<DueFilter>(DUE_FILTER_LABELS, value);
      return due === null || due === 'any' ? null : { kind: 'due', due };
    }
    default:
      return null;
  }
}

/** The word a tag shows as, and that the agent reads in its place. */
export function promptTagLabel(tag: PromptTag): string {
  switch (tag.kind) {
    case 'column':
      return tag.column;
    case 'project':
      return tag.project;
    case 'age':
      return AGE_TAG_LABELS[tag.age];
    case 'due':
      return DUE_FILTER_LABELS[tag.due];
  }
}

/** The text a tag is kept as in a prompt, for example `{{column:Done}}`. */
export function promptTagToken(tag: PromptTag): string {
  return `{{${tag.kind}:${promptTagLabel(tag)}}}`;
}

/**
 * Splits a prompt into plain text and tags. Only a token of a known kind with a value of that kind is a tag;
 * anything else in double braces, such as a template or JSON, stays plain text. Kinds and values match ignoring
 * case.
 */
export function splitPromptTags(text: string): PromptSegment[] {
  const segments: PromptSegment[] = [];
  let plain = '';
  let last = 0;
  for (const match of text.matchAll(TOKEN)) {
    const tag = readTag(match[1] ?? '', match[2] ?? '');
    if (tag === null) continue;
    plain += text.slice(last, match.index);
    if (plain !== '') segments.push({ type: 'text', text: plain });
    plain = '';
    segments.push({ type: 'tag', tag, source: match[0] });
    last = match.index + match[0].length;
  }
  plain += text.slice(last);
  if (plain !== '') segments.push({ type: 'text', text: plain });
  return segments;
}

function sameTag(a: PromptTag, b: PromptTag): boolean {
  return a.kind === b.kind && sameText(promptTagLabel(a), promptTagLabel(b));
}

/** The tags a prompt holds, each once, in the order they first appear. */
export function promptTagsIn(text: string): PromptTag[] {
  const tags: PromptTag[] = [];
  for (const segment of splitPromptTags(text)) {
    if (segment.type === 'tag' && !tags.some((tag) => sameTag(tag, segment.tag))) tags.push(segment.tag);
  }
  return tags;
}

/** The prompt as the agent reads it: every tag replaced by its label. */
export function expandPromptTags(text: string): string {
  return splitPromptTags(text)
    .map((segment) => (segment.type === 'text' ? segment.text : promptTagLabel(segment.tag)))
    .join('');
}

/** The columns a prompt's column tags name, each once. */
export function promptTagColumns(text: string): Status[] {
  return promptTagsIn(text).flatMap((tag) => (tag.kind === 'column' ? [tag.column] : []));
}

function ageMeaning(age: AgeTag): string {
  if (age === 'notStale') return `a task whose Age is ${tierName('green')}`;
  return `a task whose Age is ${tierName('amber')}, ${tierName('orange')} or ${tierName('red')}`;
}

function dueMeaning(due: DueTag, today: LocalDate): string {
  switch (due) {
    case 'overdue':
      return `a task with a Due date before ${today}`;
    case 'today':
      return `a task with a Due date of ${today}`;
    case 'thisWeek':
      return `a task with a Due date from ${today} to ${endOfWeek(today)}`;
    case 'none':
      return 'a task with no Due date';
  }
}

/**
 * What a tag means, in terms of the facts listed with each task the agent gets, for example
 * `Overdue: a task with a Due date before 2026-12-03`.
 */
export function promptTagMeaning(tag: PromptTag, today: LocalDate): string {
  const meaning = (() => {
    switch (tag.kind) {
      case 'column':
        return `a task whose Column is ${tag.column}`;
      case 'project':
        return `a task under the project heading “${tag.project}”`;
      case 'age':
        return ageMeaning(tag.age);
      case 'due':
        return dueMeaning(tag.due, today);
    }
  })();
  return `${promptTagLabel(tag)}: ${meaning}`;
}

/**
 * The tags the Open agent dialog offers: every column in board order, every project that fits in a token from
 * A to Z, the two ages and the four due dates.
 */
export function promptTagGroups(projects: readonly string[]): PromptTagGroup[] {
  const projectNames = [...new Set(projects)]
    .filter(isTaggableProject)
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
  return [
    { kind: 'column', tags: COLUMNS.map((column) => ({ kind: 'column', column })) },
    { kind: 'project', tags: projectNames.map((project) => ({ kind: 'project', project })) },
    { kind: 'age', tags: AGE_TAGS.map((age) => ({ kind: 'age', age })) },
    { kind: 'due', tags: DUE_TAGS.map((due) => ({ kind: 'due', due })) },
  ];
}

/**
 * Puts a tag's token in place of the selection from `start` to `end`, with a space before it unless it starts the
 * text or follows white space, and a space after it unless white space or punctuation follows. Returns the new
 * text and where the caret goes: after the token and any space added after it.
 */
export function insertPromptTag(
  text: string,
  start: number,
  end: number,
  tag: PromptTag,
): { text: string; caret: number } {
  const from = Math.max(0, Math.min(start, end, text.length));
  const to = Math.min(text.length, Math.max(start, end, from));
  const before = text.slice(0, from);
  const after = text.slice(to);
  const lead = before === '' || /\s$/.test(before) ? '' : ' ';
  const trail = /^[\s.,;:!?)\]]/.test(after) ? '' : ' ';
  const inserted = `${lead}${promptTagToken(tag)}${trail}`;
  return { text: `${before}${inserted}${after}`, caret: before.length + inserted.length };
}
