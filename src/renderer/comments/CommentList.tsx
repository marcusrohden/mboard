import type { ReactNode } from 'react';
import type { TaskComment } from '../../shared/contract';
import { formatLogTime } from '../lib/format';
import { MarkdownText } from '../markdown/MarkdownText';
import styles from './CommentList.module.css';

interface CommentListProps {
  comments: readonly TaskComment[];
  className?: string;
  /** Replaces each comment's date line and text, for example with controls that change them. */
  renderComment?: (comment: TaskComment) => ReactNode;
}

/**
 * A comment's date and time as the comment lists show it, followed by `(edited)` when its text was changed in the
 * app. An undated comment shows nothing.
 */
export function CommentTime({ comment }: { comment: TaskComment }) {
  if (comment.at === '') return null;
  return (
    <span className={styles.stamp}>
      <time>{formatLogTime(comment.at)}</time>
      {comment.edited === true && <span className={styles.edited}>(edited)</span>}
    </span>
  );
}

/** A comment's text, rendered as markdown. */
export function CommentText({ text }: { text: string }) {
  return <MarkdownText text={text} className={styles.text} />;
}

/**
 * Comments in the order given, each with its date and time above its text, rendered as markdown. An undated one
 * shows its text only.
 */
export function CommentList({ comments, className, renderComment }: CommentListProps) {
  return (
    <ol className={[styles.list, className].filter(Boolean).join(' ')}>
      {comments.map((comment, index) => (
        <li key={`${comment.at}-${index}`} className={styles.comment}>
          {renderComment === undefined ? (
            <>
              <CommentTime comment={comment} />
              <CommentText text={comment.text} />
            </>
          ) : (
            renderComment(comment)
          )}
        </li>
      ))}
    </ol>
  );
}
