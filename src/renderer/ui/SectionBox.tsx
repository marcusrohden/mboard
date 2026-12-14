import { useId, type ReactNode } from 'react';
import styles from './SectionBox.module.css';

interface SectionBoxProps {
  title: string;
  /** How many things the box holds, shown beside its title. */
  count?: number;
  /** Controls that sit at the right of the title, such as a button that adds to the box. */
  actions?: ReactNode;
  children: ReactNode;
}

/**
 * A titled box that sets a part of a view apart, on the board columns' background, named for screen readers by its
 * title, with any `actions` beside the title.
 */
export function SectionBox({ title, count, actions, children }: SectionBoxProps) {
  const headingId = useId();
  return (
    <section className={styles.box} aria-labelledby={headingId}>
      <div className={styles.head}>
        <h2 id={headingId} className={styles.heading}>
          {title}
          {count !== undefined && (
            <>
              {' '}
              <span className={styles.count}>{count}</span>
            </>
          )}
        </h2>
        {actions !== undefined && <div className={styles.actions}>{actions}</div>}
      </div>
      {children}
    </section>
  );
}
