import type { ReactNode } from 'react';
import { SectionBox } from '../ui/SectionBox';
import styles from './LiveAgents.module.css';

interface LiveAgentsProps {
  /** How many sessions the box shows. */
  count: number;
  /** How many sessions running are hidden and not shown (ADR 0053). */
  hiddenCount?: number;
  /** What sits beside the box's title, such as New agent and the layout picker. */
  actions?: ReactNode;
  /** The sessions as the layout shows them: their name boxes, or their cards. */
  children: ReactNode;
}

/**
 * The Agents view's box of the Claude Code sessions running on this Mac, under the tasks, saying so when there are
 * none, or when every one is hidden, with `actions` beside its title.
 */
export function LiveAgents({ count, hiddenCount = 0, actions, children }: LiveAgentsProps) {
  return (
    <SectionBox title="Live agents" count={count} actions={actions}>
      {count === 0 && hiddenCount > 0 ? (
        <p className={styles.empty}>
          {hiddenCount === 1 ? 'The only agent running is hidden.' : `All ${hiddenCount} agents running are hidden.`}{' '}
          Show them with Show hidden.
        </p>
      ) : count === 0 ? (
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
