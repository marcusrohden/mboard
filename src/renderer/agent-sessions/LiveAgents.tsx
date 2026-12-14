import type { ReactNode } from 'react';
import { SectionBox } from '../ui/SectionBox';
import styles from './LiveAgents.module.css';

interface LiveAgentsProps {
  /** How many sessions are running. */
  count: number;
  /** The sessions as the layout shows them: their name boxes, or their cards. */
  children: ReactNode;
}

/**
 * The Agents view's box of the Claude Code sessions running on this Mac, under the In progress tasks, saying so when
 * there are none.
 */
export function LiveAgents({ count, children }: LiveAgentsProps) {
  return (
    <SectionBox title="Live agents" count={count}>
      {count === 0 ? (
        <p className={styles.empty}>
          No Claude Code sessions are running on this Mac. Sessions in the cloud, on the web or on your phone don&apos;t
          show here.
        </p>
      ) : (
        children
      )}
    </SectionBox>
  );
}
