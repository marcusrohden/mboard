import { useId, useMemo, type DragEvent } from 'react';
import { promptTagGroups, promptTagLabel, promptTagToken, type PromptTag, type PromptTagKind } from '../../domain';
import fields from '../ui/fields.module.css';
import styles from './AgentPromptsDialog.module.css';
import tagStyles from './PromptTag.module.css';

interface PromptTagPaletteProps {
  /** The board's projects, each offered as a tag. */
  projects: readonly string[];
  /** Adds the tag to the prompt where the caret was. */
  onInsert: (tag: PromptTag) => void;
}

const GROUP_NAMES: Readonly<Record<PromptTagKind, string>> = {
  column: 'Columns',
  project: 'Projects',
  age: 'Age',
  due: 'Due',
};

const CHIP_TITLE = 'Drag into the prompt, or click to add it at the cursor';

function TagButton({ tag, onInsert }: { tag: PromptTag; onInsert: (tag: PromptTag) => void }) {
  const label = promptTagLabel(tag);

  function startDrag(event: DragEvent<HTMLButtonElement>): void {
    event.dataTransfer.setData('text/plain', promptTagToken(tag));
    event.dataTransfer.effectAllowed = 'copy';
  }

  return (
    <button
      type="button"
      draggable
      className={tagStyles.tag}
      data-prompt-tag={tag.kind}
      aria-label={`${label} tag`}
      title={CHIP_TITLE}
      onDragStart={startDrag}
      onClick={() => onInsert(tag)}
    >
      {label}
    </button>
  );
}

/**
 * The tags a prompt can hold (ADR 0021), grouped as Columns, Projects, Age and Due. Each one drags into the
 * prompt's text as its token, or, clicked or pressed, is added where the caret last was.
 */
export function PromptTagPalette({ projects, onInsert }: PromptTagPaletteProps) {
  const headingId = useId();
  const groups = useMemo(() => promptTagGroups(projects).filter((group) => group.tags.length > 0), [projects]);

  return (
    <section aria-labelledby={headingId} className={styles.tags}>
      <div className={fields.labelRow}>
        <span id={headingId} className={fields.label}>
          Tags
        </span>
        <span className={styles.note}>Drag one into the prompt, or click it to add it at the cursor.</span>
      </div>
      <div className={styles.tagGroups}>
        {groups.map((group) => (
          <div key={group.kind} role="group" aria-label={GROUP_NAMES[group.kind]} className={styles.tagGroup}>
            <span aria-hidden="true" className={styles.tagGroupName}>
              {GROUP_NAMES[group.kind]}
            </span>
            {group.tags.map((tag) => (
              <TagButton key={promptTagToken(tag)} tag={tag} onInsert={onInsert} />
            ))}
          </div>
        ))}
      </div>
    </section>
  );
}
