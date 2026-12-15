import { useId, useState, type FormEvent, type RefObject } from 'react';
import { MAX_QUESTION_ANSWER_LENGTH, isQuestionPickable, type ChatQuestion, type QuestionReview } from '../../domain';
import { ShortcutHint } from '../shortcuts/shortcuts';
import { Button } from '../ui/Button';
import styles from './QuestionCard.module.css';

interface QuestionCardProps {
  questions: readonly ChatQuestion[];
  /** The question the terminal shows now, the one the person answers. */
  activeIndex: number;
  /** Whether an answer can be sent now: none is already under way. */
  isEnabled: boolean;
  /** Picks the answer at `optionIndex` to the question at `questionIndex`. */
  onPick: (questionIndex: number, optionIndex: number) => void;
  /** Answers the question at `questionIndex` with the person's own words. Resolves whether it was sent. */
  onWrite: (questionIndex: number, text: string) => Promise<boolean>;
  /** Declines the question, as Esc does in the terminal, so the person can tell Claude something else. */
  onCancel: () => void;
  /** The card itself, which takes focus when the drawer moves it here. */
  cardRef?: RefObject<HTMLElement | null>;
}

/**
 * The question Claude is waiting on, as a card: its tag, its text and each answer Claude offers, with what it means,
 * as a button that picks it, and a box to write an answer of one's own. A question with several questions shows the
 * one the terminal shows, and how far along it is. A question whose answers can't be picked by number, such as one
 * that takes several, lists them, and is answered with the terminal's keys. Cancel, or Esc, declines it.
 */
export function QuestionCard({
  questions,
  activeIndex,
  isEnabled,
  onPick,
  onWrite,
  onCancel,
  cardRef,
}: QuestionCardProps) {
  const question = questions[activeIndex];
  const headingId = useId();
  if (question === undefined) return null;
  const isPickableQuestion = isQuestionPickable(question);
  return (
    <section ref={cardRef} className={styles.card} aria-labelledby={headingId} tabIndex={-1}>
      <div className={styles.head}>
        {question.header !== null && <span className={styles.header}>{question.header}</span>}
        {questions.length > 1 && (
          <span className={styles.progress}>{`Question ${activeIndex + 1} of ${questions.length}`}</span>
        )}
        <Button
          variant="quiet"
          className={styles.cancel}
          aria-label="Cancel the question"
          aria-keyshortcuts="Escape"
          disabled={!isEnabled}
          onClick={onCancel}
        >
          Cancel
          <ShortcutHint text="Esc" />
        </Button>
      </div>
      <h3 id={headingId} className={styles.question}>
        {question.question}
      </h3>
      {isPickableQuestion ? (
        <ol className={styles.options} aria-label="Answers">
          {question.options.map((option, optionIndex) => (
            <li key={optionIndex}>
              <button
                type="button"
                className={styles.option}
                disabled={!isEnabled}
                onClick={() => onPick(activeIndex, optionIndex)}
              >
                <span className={styles.number} aria-hidden="true">
                  {optionIndex + 1}
                </span>
                <span className={styles.optionText}>
                  <span className={styles.label}>{option.label}</span>
                  {option.description !== null && <span className={styles.description}>{option.description}</span>}
                </span>
              </button>
            </li>
          ))}
        </ol>
      ) : (
        <>
          <ul className={styles.options} aria-label="Answers">
            {question.options.map((option, optionIndex) => (
              <li key={optionIndex} className={styles.listedOption}>
                <span className={styles.label}>{option.label}</span>
                {option.description !== null && <span className={styles.description}>{option.description}</span>}
              </li>
            ))}
          </ul>
          <p className={styles.note}>
            {question.isMultiSelect
              ? 'This question takes several answers: pick them with the terminal keys below.'
              : 'This question has too many answers to pick here: pick one with the terminal keys below.'}
          </p>
        </>
      )}
      {isPickableQuestion && (
        <OwnAnswer
          key={`${activeIndex}:${question.question}`}
          isEnabled={isEnabled}
          onWrite={(text) => onWrite(activeIndex, text)}
        />
      )}
    </section>
  );
}

interface QuestionReviewCardProps {
  questions: readonly ChatQuestion[];
  /** The answers as the terminal lists them. */
  review: QuestionReview;
  /** Whether the answers can be submitted now: no answer is already under way. */
  isEnabled: boolean;
  /** Submits the answers to Claude. */
  onSubmit: () => void;
  /** Declines the whole call, as Esc does in the terminal. */
  onCancel: () => void;
  /** The card itself, which takes focus when the drawer moves it here. */
  cardRef?: RefObject<HTMLElement | null>;
}

/**
 * The step after the last of several questions, as a card: each question with the answer the terminal lists for it,
 * and Submit answers, which sends them all to Claude. Cancel, or Esc, declines the call, as in the terminal (ADR
 * 0044).
 */
export function QuestionReviewCard({
  questions,
  review,
  isEnabled,
  onSubmit,
  onCancel,
  cardRef,
}: QuestionReviewCardProps) {
  const headingId = useId();
  const answered = review.answers.filter((answer) => answer !== null).length;
  return (
    <section ref={cardRef} className={styles.card} aria-labelledby={headingId} tabIndex={-1}>
      <div className={styles.head}>
        <span className={styles.progress}>{`${answered} of ${questions.length} answered`}</span>
        <Button
          variant="quiet"
          className={styles.cancel}
          aria-label="Cancel the questions"
          aria-keyshortcuts="Escape"
          disabled={!isEnabled}
          onClick={onCancel}
        >
          Cancel
          <ShortcutHint text="Esc" />
        </Button>
      </div>
      <h3 id={headingId} className={styles.question}>
        Submit your answers?
      </h3>
      <dl className={styles.review}>
        {questions.map((question, index) => {
          const answer = review.answers[index] ?? null;
          return (
            <div key={index} className={styles.reviewRow}>
              <dt className={styles.description}>{question.question}</dt>
              <dd className={answer === null ? styles.unanswered : styles.label}>{answer ?? 'Not answered'}</dd>
            </div>
          );
        })}
      </dl>
      <Button variant="primary" className={styles.submit} disabled={!isEnabled} onClick={onSubmit}>
        Submit answers
      </Button>
    </section>
  );
}

/** A box to answer in one's own words, sent with Enter or Send, and kept as typed when sending fails. */
function OwnAnswer({ isEnabled, onWrite }: { isEnabled: boolean; onWrite: (text: string) => Promise<boolean> }) {
  const [text, setText] = useState('');
  const [isSending, setIsSending] = useState(false);
  const canSend = isEnabled && !isSending && text.trim() !== '';

  async function submit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (!canSend) return;
    setIsSending(true);
    const isSent = await onWrite(text.trim());
    setIsSending(false);
    if (isSent) setText('');
  }

  return (
    <form className={styles.own} onSubmit={(event) => void submit(event)}>
      <input
        className={styles.ownInput}
        aria-label="Your own answer"
        placeholder="Or write your own answer…"
        maxLength={MAX_QUESTION_ANSWER_LENGTH}
        value={text}
        onChange={(event) => setText(event.target.value.replace(/[\r\n]+/g, ' '))}
      />
      <Button type="submit" variant="primary" disabled={!canSend}>
        Answer
      </Button>
    </form>
  );
}
