import { useId, useMemo, useRef, useState, type Ref, type SyntheticEvent } from 'react';
import { insertPromptTag, normaliseAgentPromptDraft, type AgentPromptDraft, type PromptTag } from '../../domain';
import type { ExtraRemarkPlugins } from '../markdown/MarkdownText';
import { MarkdownTextArea, type CaretRequest } from '../markdown/MarkdownTextArea';
import { AUTOFOCUS_ATTRIBUTE } from '../ui/Modal';
import fields from '../ui/fields.module.css';
import { PromptDiff } from './PromptDiff';
import { PromptTagPalette } from './PromptTagPalette';
import { remarkPromptTags } from './remark-prompt-tags';
import { isDraftDirty, type PromptDraft } from './use-agent-prompts';
import styles from './AgentPromptsDialog.module.css';

/** The textarea's selection, with the text it was measured in, so a selection from other text isn't used. */
interface TextSelection {
  start: number;
  end: number;
  text: string;
}

interface PromptEditorProps {
  draft: PromptDraft;
  /** The board's projects, which the tag palette offers. */
  projects: readonly string[];
  /** The version a save would add. */
  nextVersion: number;
  problem: string | null;
  nameRef: Ref<HTMLInputElement>;
  /** The prompt's text field: its rendered view or its textarea, whichever is showing. */
  textRef: Ref<HTMLElement>;
  onChange: (patch: Partial<AgentPromptDraft>) => void;
}

function selectionOf(event: SyntheticEvent<HTMLTextAreaElement>): TextSelection {
  const { selectionStart, selectionEnd, value } = event.currentTarget;
  return { start: selectionStart, end: selectionEnd, text: value };
}

/**
 * The prompt's name and text, the text rendered as markdown until it is clicked, and, while they differ from the saved prompt, its unsaved changes as a diff. A
 * new prompt's diff shows its whole text as added. Why a save was refused shows under the text.
 *
 * Above the text, the tag palette (ADR 0021): a tag dragged into the text drops where the pointer is, and one
 * clicked or pressed replaces the last selection in the text, or goes at its end, then the caret follows it. The
 * rendered text shows its tags as chips.
 */
export function PromptEditor({ draft, projects, nextVersion, problem, nameRef, textRef, onChange }: PromptEditorProps) {
  const ids = { name: useId(), text: useId(), problem: useId() };
  const describedBy = problem === null ? undefined : ids.problem;
  const after = normaliseAgentPromptDraft(draft);
  const before = draft.id === null ? { name: after.name, text: '' } : draft.base;
  const lastSelection = useRef<TextSelection | null>(null);
  const [caretRequest, setCaretRequest] = useState<CaretRequest | null>(null);
  const remarkPlugins = useMemo<ExtraRemarkPlugins>(
    () => [[remarkPromptTags, { knownProjects: projects }]],
    [projects],
  );

  function insertTag(tag: PromptTag): void {
    const selection = lastSelection.current?.text === draft.text ? lastSelection.current : null;
    const end = draft.text.length;
    const inserted = insertPromptTag(draft.text, selection?.start ?? end, selection?.end ?? end, tag);
    lastSelection.current = { start: inserted.caret, end: inserted.caret, text: inserted.text };
    onChange({ text: inserted.text });
    setCaretRequest({ at: inserted.caret });
  }

  return (
    <>
      <div className={fields.field}>
        <label htmlFor={ids.name} className={fields.label}>
          Name
        </label>
        <input
          ref={nameRef}
          id={ids.name}
          type="text"
          value={draft.name}
          aria-invalid={problem !== null || undefined}
          aria-describedby={describedBy}
          onChange={(event) => onChange({ name: event.target.value })}
        />
      </div>
      <PromptTagPalette projects={projects} onInsert={insertTag} />
      <div className={`${fields.field} ${styles.textField}`}>
        <label htmlFor={ids.text} className={fields.label}>
          Prompt
        </label>
        <MarkdownTextArea
          ref={textRef}
          id={ids.text}
          label="Prompt"
          className={styles.textArea}
          previewClassName={styles.textArea}
          value={draft.text}
          remarkPlugins={remarkPlugins}
          caretRequest={caretRequest}
          aria-describedby={describedBy}
          {...{ [AUTOFOCUS_ATTRIBUTE]: '' }}
          onSelect={(event) => (lastSelection.current = selectionOf(event))}
          onChange={(event) => {
            lastSelection.current = selectionOf(event);
            onChange({ text: event.target.value });
          }}
        />
      </div>
      {problem !== null && (
        <p id={ids.problem} role="alert" className={fields.error}>
          {problem}
        </p>
      )}
      {isDraftDirty(draft) && (
        <section aria-label="Unsaved changes" className={styles.changes}>
          <h3 className={styles.sectionHeading}>
            {draft.id === null ? 'New prompt' : 'Unsaved changes'} · Save adds version {nextVersion}
          </h3>
          <PromptDiff before={before} after={after} label="Unsaved changes" sameText="No text yet." />
        </section>
      )}
    </>
  );
}
