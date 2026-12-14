import {
  CONTEXT_WARNING_SHARE,
  contextPercent,
  contextShare,
  isAwaitingBackground,
  isContextHigh,
  workingFolder,
} from '../../domain';
import type { AgentSession, AgentSessionActivity, Subagent } from '../../shared/contract';
import { Button } from '../ui/Button';
import { TrashIcon } from '../ui/TrashIcon';
import {
  SESSION_STATE_LABELS,
  SUBAGENT_STATE_LABELS,
  entrypointLabel,
  formatAgo,
  formatUptime,
  openDescription,
  sessionName,
  shortModel,
  shortenPath,
} from './agent-session-text';
import styles from './AgentsView.module.css';

/** Where stopping a session has got to: not asked, SIGTERM sent, or SIGTERM ignored long enough to offer SIGKILL. */
export type StopProgress = 'none' | 'stopping' | 'forceable';

interface AgentSessionCardProps {
  session: AgentSession;
  now: number;
  stopProgress: StopProgress;
  isOpening: boolean;
  onOpen: () => void;
  onStop: (force: boolean) => void;
  /** Runs `/clear` in the session, for one in a terminal, which Herdr hosts. */
  onClearContext?: () => void;
  isClearing?: boolean;
  /** Opens the session's conversation in the chat drawer. */
  onChat?: () => void;
}

/**
 * One running agent session: its name, which opens it where it lives, its state, Chat and, for a terminal session,
 * Clear context, which runs `/clear`; where it was started, its model, uptime, tool calls, pid and folder, its latest
 * tool call and prompt, and its subagents; and in its bottom corner a bin that stops it, once confirmed.
 */
export function AgentSessionCard({
  session,
  now,
  stopProgress,
  isOpening,
  onOpen,
  onStop,
  onClearContext,
  isClearing = false,
  onChat,
}: AgentSessionCardProps) {
  const { record, activity, state } = session;
  const folder = workingFolder(session);
  const name = sessionName(session);
  const openTitle = openDescription(session);
  const model = shortModel(activity.model);

  return (
    <article className={styles.card} data-state={state} aria-label={`${name}, ${SESSION_STATE_LABELS[state]}`}>
      <div className={styles.cardHead}>
        <span className={styles.dot} data-state={state} aria-hidden="true" />
        {openTitle === null ? (
          <span className={styles.title}>{name}</span>
        ) : (
          <button type="button" className={styles.titleButton} title={openTitle} disabled={isOpening} onClick={onOpen}>
            {name}
          </button>
        )}
        <span className={styles.stateLabel}>{SESSION_STATE_LABELS[state]}</span>
        {onChat !== undefined && (
          <Button variant="quiet" aria-label={`Chat with ${name}`} onClick={onChat}>
            Chat
          </Button>
        )}
        {onClearContext !== undefined && record.entrypoint === 'cli' && (
          <Button
            variant="quiet"
            aria-label={`Clear the context of ${name}`}
            title="Runs /clear, so the agent starts its context afresh"
            disabled={isClearing}
            onClick={onClearContext}
          >
            {isClearing ? 'Clearing…' : 'Clear context'}
          </Button>
        )}
      </div>
      <div className={styles.meta}>
        <span className={styles.badge}>{entrypointLabel(record.entrypoint)}</span>
        {model !== null && <span>{model}</span>}
        <span>{formatUptime(record.startedAt, now)}</span>
        <span>{`${activity.toolCalls} tool ${activity.toolCalls === 1 ? 'call' : 'calls'}`}</span>
        <ContextUse activity={activity} />
        {isAwaitingBackground(session) && (
          <span className={styles.background}>
            {`${activity.backgroundTasks.length} ${activity.backgroundTasks.length === 1 ? 'task' : 'tasks'} in background`}
          </span>
        )}
        <span>{`pid ${record.pid}`}</span>
        <span className={styles.path} title={folder ?? ''}>
          {shortenPath(folder)}
        </span>
      </div>
      <ActivityLine activity={activity} now={now} />
      {session.subagents.length > 0 && <SubagentList subagents={session.subagents} now={now} />}
      <div className={styles.cardFoot}>
        <StopControl progress={stopProgress} name={name} onStop={onStop} />
      </div>
    </article>
  );
}

/** How much of its context window the session has used, flagged once it is high. */
function ContextUse({ activity }: { activity: AgentSessionActivity }) {
  const share = contextShare(activity);
  if (share === null) return null;
  const isHigh = isContextHigh(activity);
  return (
    <span
      className={styles.context}
      data-high={isHigh}
      title={isHigh ? `Context is past ${Math.round(CONTEXT_WARNING_SHARE * 100)}% of the window` : undefined}
    >
      {isHigh && (
        <span className={styles.warning} aria-hidden="true">
          !
        </span>
      )}
      {`${contextPercent(share)}% context`}
    </span>
  );
}

function StopControl({
  progress,
  name,
  onStop,
}: {
  progress: StopProgress;
  name: string;
  onStop: (force: boolean) => void;
}) {
  if (progress === 'stopping') {
    return (
      <Button variant="quiet" disabled>
        Stopping…
      </Button>
    );
  }
  const force = progress === 'forceable';
  if (force) {
    return (
      <Button variant="danger" aria-label={`Force stop ${name}`} onClick={() => onStop(true)}>
        Force stop
      </Button>
    );
  }
  return (
    <button
      type="button"
      className={styles.stopIcon}
      aria-label={`Stop ${name}`}
      title="Stop this agent"
      onClick={() => onStop(false)}
    >
      <TrashIcon />
    </button>
  );
}

function ActivityLine({ activity, now }: { activity: AgentSessionActivity; now: number }) {
  return (
    <div className={styles.activity}>
      <div className={styles.activityRow}>
        <span className={styles.tool}>{activity.lastTool ?? '—'}</span>
        <span className={styles.summary}>
          {activity.lastToolSummary ?? (activity.lastTool === null ? 'No tool calls seen yet' : '')}
        </span>
        <span className={styles.ago}>{formatAgo(activity.lastEventAt, now)}</span>
      </div>
      {activity.lastPrompt !== null && <div className={styles.prompt}>{activity.lastPrompt}</div>}
    </div>
  );
}

function SubagentList({ subagents, now }: { subagents: readonly Subagent[]; now: number }) {
  const running = subagents.filter((subagent) => subagent.state === 'running').length;
  return (
    <section className={styles.subagents} aria-label="Subagents">
      <div className={styles.subagentsHead}>
        <span>{`Subagents · ${subagents.length}`}</span>
        {running > 0 && <span>{`${running} running`}</span>}
      </div>
      <ul className={styles.subagentList}>
        {subagents.map((subagent) => (
          <li key={subagent.id} className={styles.subagent} data-state={subagent.state}>
            <span className={styles.dot} data-state={subagent.state} aria-hidden="true" />
            <span className={styles.subagentType}>{subagent.agentType ?? 'agent'}</span>
            <span className={styles.subagentDescription}>{subagent.description ?? ''}</span>
            <span className={styles.ago}>
              {`${SUBAGENT_STATE_LABELS[subagent.state]} · ${formatAgo(subagent.updatedAt, now)}`}
            </span>
            <span className={styles.subagentNow}>
              <span className={styles.tool}>{subagent.activity.lastTool ?? '—'}</span>
              <span className={styles.summary}>{subagent.activity.lastToolSummary ?? ''}</span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
