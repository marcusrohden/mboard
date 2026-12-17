import { useEffect, useId, useMemo, type ReactNode } from 'react';
import type { CityStage } from '../../domain';
import type { AgentSession } from '../../shared/contract';
import { CITY_STAGE_WORDS } from '../agent-city/city-text';
import { isSessionOpen, type AgentLayoutProps } from './agent-layout';
import { AgentSessionCard } from './AgentSessionCard';
import { IdleAgentRow } from './IdleAgentRow';
import { useInactiveGroupOpen } from './inactive-after';
import { LiveAgents } from './LiveAgents';
import { countByStage, groupByStage } from './stage-groups';
import { StageSummary, stageColourStyle, stageTitle } from './StageSummary';
import type { AgentSessionActions } from './use-agent-session-actions';
import styles from './AgentsView.module.css';

interface AgentCardsProps extends AgentLayoutProps {
  now: number;
  /** What each agent is doing, settled so a card doesn't jump between groups (ADR 0047). */
  stageOf: (session: AgentSession) => CityStage;
  actions: AgentSessionActions;
}

/** Whether the stage's agents rest, shown one to a line rather than as cards. */
function isRestingStage(stage: CityStage): stage is 'idle' | 'inactive' {
  return stage === 'idle' || stage === 'inactive';
}

/**
 * The Agents view as cards grouped by what the agents are doing, waiting on the person first, under a bar and a
 * count of each stage (ADR 0047): a card for each working agent and a row for each idle one. Agents not active sit
 * in a last group that opens and closes, closed until the person opens it, and open while one of them has its chat
 * open (ADR 0067). The open agent's card or row is ringed in its own colour, though a subagent of it was picked in
 * the city.
 */
export function AgentCards({
  sessions,
  open,
  hueOf,
  onOpen,
  profileOf,
  liveAgentsActions,
  emptyNote,
  children,
  now,
  stageOf,
  actions,
}: AgentCardsProps) {
  const groups = useMemo(() => groupByStage(sessions, stageOf), [sessions, stageOf]);
  const entryOf = (session: AgentSession, stage: CityStage) =>
    isRestingStage(stage) ? (
      <IdleAgentRow
        key={session.key}
        session={session}
        stage={stage}
        now={now}
        stopProgress={actions.stopProgressOf(session)}
        onStop={(force) => actions.requestStop(session, force)}
        profile={profileOf(session.key)}
        onClearContext={() => actions.clearContext(session)}
        isClearing={actions.isClearing(session.key)}
        onChat={() => onOpen(session.key)}
        isChatOpen={isSessionOpen(open, session.key)}
        hue={hueOf(session.key)}
      />
    ) : (
      <AgentSessionCard
        key={session.key}
        session={session}
        now={now}
        stopProgress={actions.stopProgressOf(session)}
        stage={stage}
        onStop={(force) => actions.requestStop(session, force)}
        profile={profileOf(session.key)}
        onClearContext={() => actions.clearContext(session)}
        isClearing={actions.isClearing(session.key)}
        onChat={() => onOpen(session.key)}
        isChatOpen={isSessionOpen(open, session.key)}
        hue={hueOf(session.key)}
      />
    );
  return (
    <div className={styles.sections}>
      {children}
      <LiveAgents count={sessions.length} emptyNote={emptyNote} actions={liveAgentsActions}>
        <StageSummary counts={countByStage(sessions, stageOf)} />
        <div className={styles.groups}>
          {groups.map(({ stage, items }) => {
            const entries = (
              <div className={isRestingStage(stage) ? styles.idleRows : styles.grid}>
                {items.map((session) => entryOf(session, stage))}
              </div>
            );
            return stage === 'inactive' ? (
              <InactiveGroup
                key={stage}
                count={items.length}
                hasOpenChat={items.some((session) => isSessionOpen(open, session.key))}
              >
                {entries}
              </InactiveGroup>
            ) : (
              <section key={stage} className={styles.group} aria-label={`${stageTitle(stage)}, ${items.length}`}>
                <div className={styles.groupHead} style={stageColourStyle(stage)} aria-hidden="true">
                  <span className={styles.stage}>{CITY_STAGE_WORDS[stage]}</span>
                  <span className={styles.groupCount}>{items.length}</span>
                </div>
                {entries}
              </section>
            );
          })}
        </div>
      </LiveAgents>
    </div>
  );
}

/**
 * The last group, of agents not active: its head a button that opens and closes it, remembered. Opening one of its
 * agents' chats opens it, and it can't be closed while that chat is open, so the ring on the agent can be seen and
 * focus can go back to the agent's name when the chat closes.
 */
function InactiveGroup({ count, hasOpenChat, children }: { count: number; hasOpenChat: boolean; children: ReactNode }) {
  const { isOpen: isKeptOpen, setOpen } = useInactiveGroupOpen();
  const bodyId = useId();
  const lockedNoteId = useId();
  useEffect(() => {
    if (hasOpenChat && !isKeptOpen) setOpen(true);
  }, [hasOpenChat, isKeptOpen, setOpen]);
  const isOpen = isKeptOpen || hasOpenChat;
  const title = stageTitle('inactive');
  return (
    <section className={styles.group} aria-label={`${title}, ${count}`}>
      <button
        type="button"
        className={`${styles.groupHead} ${styles.groupToggle}`}
        style={stageColourStyle('inactive')}
        aria-expanded={isOpen}
        aria-controls={bodyId}
        aria-disabled={hasOpenChat || undefined}
        aria-describedby={hasOpenChat ? lockedNoteId : undefined}
        onClick={() => {
          if (!hasOpenChat) setOpen(!isOpen);
        }}
      >
        <span className={styles.groupChevron} aria-hidden="true">
          {isOpen ? '▾' : '▸'}
        </span>
        <span className={styles.stage}>{CITY_STAGE_WORDS.inactive}</span>
        <span className={styles.groupCount}>{count}</span>
        {hasOpenChat && (
          <span id={lockedNoteId} className={styles.groupNote}>
            Stays open while one of these agents has its chat open
          </span>
        )}
      </button>
      <div id={bodyId} hidden={!isOpen}>
        {children}
      </div>
    </section>
  );
}
