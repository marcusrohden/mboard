import { useId, type ReactNode } from 'react';
import styles from './SectionBox.module.css';

interface SectionBoxProps {
  title: string;
  /** How many things the box holds, shown beside its title. */
  count?: number;
  children: ReactNode;
}

/**
 * A titled box that sets a part of a view apart, on the board columns' background, named for screen readers by its
 * title.
 */
export function SectionBox({ title, count, children }: SectionBoxProps) {
  const headingId = useId();
  return (
    <section className={styles.box} aria-labelledby={headingId}>
      <h2 id={headingId} className={styles.heading}>
        {title}
        {count !== undefined && (
          <>
            {' '}
            <span className={styles.count}>{count}</span>
          </>
        )}
      </h2>
      {children}
    </section>
  );
}
