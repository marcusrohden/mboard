import { useEffect, useRef } from 'react';
import type { SlashPicker } from './use-slash-picker';
import styles from './SlashCommandPicker.module.css';

/**
 * The session's skills and commands that match what follows the slash in the reply box, above it, the active one
 * highlighted and kept in view. A click picks one; the reply box keeps focus throughout.
 */
export function SlashCommandPicker({ picker }: { picker: SlashPicker }) {
  const listRef = useRef<HTMLUListElement>(null);
  const { matches, activeIndex } = picker;

  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, matches]);

  if (!picker.isOpen) return null;
  if (picker.hasFailed || matches === null || matches.length === 0) {
    const notice = picker.hasFailed
      ? 'Couldn’t list the skills and commands. Type / again to retry.'
      : matches === null
        ? 'Looking for skills and commands…'
        : 'No skill or command matches.';
    return <p className={styles.empty}>{notice}</p>;
  }
  return (
    <ul ref={listRef} id={picker.listId} className={styles.list} role="listbox" aria-label="Skills and commands">
      {matches.map((command, index) => (
        <li
          key={command.name}
          id={picker.optionId(index)}
          className={styles.option}
          role="option"
          aria-selected={index === activeIndex}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => picker.choose(command)}
        >
          <span className={styles.name}>
            {`/${command.name}`}
            {command.argumentHint !== null && <span className={styles.hint}>{` ${command.argumentHint}`}</span>}
          </span>
          {command.description !== null && <span className={styles.description}>{command.description}</span>}
        </li>
      ))}
    </ul>
  );
}
