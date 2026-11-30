import { useState } from 'react';
import { newestCommentsFirst } from '../../domain';
import type { LocalDate, LocalDateTime, TaskComment } from '../../shared/contract';
import { CommentList } from '../comments/CommentList';
import { MarkdownTextArea } from '../markdown/MarkdownTextArea';
import { Button } from '../ui/Button';
import fields from '../ui/fields.module.css';
import { CommentEntry } from './CommentEntry';
import styles from './Drawer.module.css';

interface CommentsSectionProps {
  comments: readonly TaskComment[];
  readOnly: boolean;
  /** When the task was created: no comment can be dated earlier. */
  created: LocalDateTime;
  today: LocalDate;
  onAdd: (text: string) => Promise<boolean>;
  onChangeDate: (comment: TaskComment, at: string) => Promise<boolean>;
  onEdit: (comment: TaskComment, text: string) => Promise<boolean>;
}

/**
 * A task's comments, newest first, with a box to add another. Cmd+Enter posts. Each comment's date can be
 * changed, to a time between the task's creation and now, and its text can be edited, which marks it edited.
 * Archived tasks show their comments but don't accept new ones, date changes or edits.
 */
export function CommentsSection({
  comments,
  readOnly,
  created,
  today,
  onAdd,
  onChangeDate,
  onEdit,
}: CommentsSectionProps) {
  const [draft, setDraft] = useState('');
  const [isPosting, setIsPosting] = useState(false);
  const canPost = draft.trim() !== '' && !isPosting;

  async function post(): Promise<void> {
    if (!canPost) return;
    setIsPosting(true);
    const added = await onAdd(draft);
    setIsPosting(false);
    if (added) setDraft('');
  }

  function renderEditableComment(comment: TaskComment) {
    return (
      <CommentEntry
        comment={comment}
        minDate={created.slice(0, 16)}
        maxDate={`${today}T23:59`}
        onChangeDate={(at) => onChangeDate(comment, at)}
        onEdit={(text) => onEdit(comment, text)}
      />
    );
  }

  return (
    <section aria-label="Comments" className={styles.section}>
      <h3 className={styles.sectionHeading}>Comments</h3>
      {comments.length === 0 ? (
        <p className={styles.muted}>No comments yet.</p>
      ) : (
        <CommentList
          comments={newestCommentsFirst(comments)}
          renderComment={readOnly ? undefined : renderEditableComment}
        />
      )}
      {!readOnly && (
        <div className={fields.field}>
          <MarkdownTextArea
            aria-label="New comment"
            label="New comment"
            placeholder="Add a comment"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                void post();
              }
            }}
          />
          <div>
            <Button disabled={!canPost} shortcutHint="addComment" onClick={() => void post()}>
              Add comment
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
