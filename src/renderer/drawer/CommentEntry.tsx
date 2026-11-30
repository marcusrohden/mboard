import { useState, type KeyboardEvent } from 'react';
import type { TaskComment } from '../../shared/contract';
import { CommentText, CommentTime } from '../comments/CommentList';
import { MarkdownTextArea } from '../markdown/MarkdownTextArea';
import { Button } from '../ui/Button';
import fields from '../ui/fields.module.css';
import { CommentDateField } from './CommentDateField';
import styles from './Drawer.module.css';

interface CommentEntryProps {
  comment: TaskComment;
  /** The earliest date and time the date input offers, `YYYY-MM-DDTHH:mm`. */
  minDate: string;
  /** The latest date and time the date input offers, `YYYY-MM-DDTHH:mm`. */
  maxDate: string;
  onChangeDate: (at: string) => Promise<boolean>;
  onEdit: (text: string) => Promise<boolean>;
}

interface CommentTextEditorProps {
  text: string;
  onSave: (text: string) => Promise<boolean>;
  onClose: () => void;
}

/**
 * The markdown source of a comment being edited, focused with the caret at the end, with Save comment and Cancel.
 * Cmd+Enter saves too. Text that is empty, or the same as before once trimmed, can't be saved. It closes once the
 * save succeeds, and keeps what was typed when it fails.
 */
function CommentTextEditor({ text, onSave, onClose }: CommentTextEditorProps) {
  const [draft, setDraft] = useState(text);
  const [isSaving, setIsSaving] = useState(false);
  const revised = draft.trim();
  const canSave = revised !== '' && revised !== text && !isSaving;

  async function save(): Promise<void> {
    if (!canSave) return;
    setIsSaving(true);
    const saved = await onSave(draft);
    setIsSaving(false);
    if (saved) onClose();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): void {
    if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return;
    event.preventDefault();
    void save();
  }

  return (
    <div className={fields.field}>
      <MarkdownTextArea
        aria-label="Edit comment"
        label="Edit comment"
        startInSource
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={handleKeyDown}
      />
      <div className={styles.commentEditActions}>
        <Button disabled={!canSave} shortcutHint="addComment" onClick={() => void save()}>
          Save comment
        </Button>
        <Button variant="quiet" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

/**
 * One comment on a live task in the drawer: its date and time, with Change date and Edit beside them, then its
 * text. Edit swaps the text for an editor of its markdown source (`CommentTextEditor`). A saved edit marks the
 * comment `(edited)` beside its date (ADR 0018).
 */
export function CommentEntry({ comment, minDate, maxDate, onChangeDate, onEdit }: CommentEntryProps) {
  const [isEditingText, setIsEditingText] = useState(false);

  if (isEditingText) {
    return (
      <>
        <CommentTime comment={comment} />
        <CommentTextEditor text={comment.text} onSave={onEdit} onClose={() => setIsEditingText(false)} />
      </>
    );
  }

  const editButton = (
    <Button variant="quiet" className={styles.commentDateButton} onClick={() => setIsEditingText(true)}>
      Edit
    </Button>
  );

  return (
    <>
      <CommentDateField comment={comment} min={minDate} max={maxDate} onSave={onChangeDate} actions={editButton} />
      <CommentText text={comment.text} />
    </>
  );
}
