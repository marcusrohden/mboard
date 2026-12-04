import { promptTagLabel, splitPromptTags, type PromptTag, type PromptTagKind } from '../../domain';
import tagStyles from './PromptTag.module.css';

/** The parts of an mdast node this plugin reads and writes. */
interface MarkdownNode {
  type: string;
  value?: string;
  children?: MarkdownNode[];
  data?: Record<string, unknown>;
}

export interface PromptTagsOptions {
  /** The board's projects. A project tag naming none of them, ignoring case, shows as unknown. */
  knownProjects: readonly string[];
}

const KIND_NAMES: Readonly<Record<PromptTagKind, string>> = {
  column: 'Column',
  project: 'Project',
  age: 'Age',
  due: 'Due date',
};

function isUnknown(tag: PromptTag, knownProjects: readonly string[]): boolean {
  if (tag.kind !== 'project') return false;
  const wanted = tag.project.toLowerCase();
  return !knownProjects.some((project) => project.toLowerCase() === wanted);
}

function chipTitle(tag: PromptTag, unknown: boolean): string {
  const title = `${KIND_NAMES[tag.kind]} tag`;
  return unknown ? `${title}. No task on the board has this project.` : title;
}

function chipNode(tag: PromptTag, knownProjects: readonly string[]): MarkdownNode {
  const unknown = isUnknown(tag, knownProjects);
  return {
    type: 'promptTag',
    data: {
      hName: 'span',
      hProperties: {
        className: [tagStyles.tag],
        dataPromptTag: tag.kind,
        ...(unknown && { dataUnknown: 'true' }),
        title: chipTitle(tag, unknown),
      },
      hChildren: [{ type: 'text', value: promptTagLabel(tag) }],
    },
  };
}

function withChips(node: MarkdownNode, knownProjects: readonly string[]): MarkdownNode[] {
  if (node.type !== 'text' || node.value === undefined) return [node];
  return splitPromptTags(node.value).map((segment) =>
    segment.type === 'text' ? { type: 'text', value: segment.text } : chipNode(segment.tag, knownProjects),
  );
}

function addChips(node: MarkdownNode, knownProjects: readonly string[]): void {
  if (node.children === undefined) return;
  node.children = node.children.flatMap((child) => withChips(child, knownProjects));
  node.children.forEach((child) => addChips(child, knownProjects));
}

/**
 * A remark plugin that shows each prompt tag in ordinary text as a chip holding its label (ADR 0021). The chip is a
 * `span` with `data-prompt-tag` set to its kind, and `data-unknown` when it names a project the board doesn't have.
 * Tags in code stay as typed, since code holds no text nodes.
 */
export function remarkPromptTags({ knownProjects }: PromptTagsOptions) {
  return (tree: MarkdownNode): void => addChips(tree, knownProjects);
}
