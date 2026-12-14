import type { AgentSession, Subagent } from '../../domain';
import { SUBAGENT_STATE_LABELS, sessionName } from './agent-session-text';
import styles from './SubagentDetails.module.css';

/** What one subagent is doing: its type and state, the session it works for, what it was asked, and its last tool. */
export function SubagentDetails({ subagent, parent }: { subagent: Subagent; parent: AgentSession }) {
  return (
    <article className={styles.subagent} aria-label={`${subagent.agentType ?? 'Subagent'} of ${sessionName(parent)}`}>
      <h3 className={styles.title}>{subagent.agentType ?? 'Subagent'}</h3>
      <p className={styles.meta}>{`${SUBAGENT_STATE_LABELS[subagent.state]} · for ${sessionName(parent)}`}</p>
      {subagent.description !== null && <p>{subagent.description}</p>}
      <p className={styles.meta}>
        {subagent.activity.lastTool === null
          ? 'No tool calls seen yet'
          : `${subagent.activity.lastTool} ${subagent.activity.lastToolSummary ?? ''}`.trim()}
      </p>
    </article>
  );
}
