import { useMemo } from 'react';
import type { CityStage } from '../../domain';
import type { AgentSession } from '../../shared/contract';
import { CITY_STAGE_WORDS } from '../agent-city/city-text';
import type { ShortcutId } from '../shortcuts/keymap';
import { isSessionOpen, type AgentLayoutProps } from './agent-layout';
import { AgentSessionCard } from './AgentSessionCard';
import { IdleAgentRow } from './IdleAgentRow';
import { LiveAgents } from './LiveAgents';
import { countByStage, groupByStage } from './stage-groups';
import { StageSummary, stageColourStyle, stageTitle } from './StageSummary';
import type { AgentSessionActions } from './use-agent-session-actions';
import styles from './AgentsView.module.css';

interface AgentCardsProps extends AgentLayoutProps {
  now: number;
  /** What each agent is doing, settled so a card doesn't jump between groups (ADR 0047). */
  stageOf: (session: AgentSession) => CityStage;
  /** The key that opens the session's chat, ⌘1 to ⌘9 by its place among the cards (ADR 0039), or `null`. */
  shortcutOf: (session: AgentSession) => ShortcutId | null;
  actions: AgentSessionActions;
}

/**
 * The Agents view as cards grouped by what the agents are doing, waiting on the person first, under a bar and a
 * count of each stage (ADR 0047): a card for each working agent and a row for each idle one. The open agent's card
 * or row is ringed in its own colour, though a subagent of it was picked in the city.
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
  shortcutOf,
  actions,
}: AgentCardsProps) {
  const groups = useMemo(() => groupByStage(sessions, stageOf), [sessions, stageOf]);
  return (
    <div className={styles.sections}>
      {children}
      <LiveAgents count={sessions.length} emptyNote={emptyNote} actions={liveAgentsActions}>
        <StageSummary counts={countByStage(sessions, stageOf)} />
        <div className={styles.groups}>
          {groups.map(({ stage, items }) => (
            <section key={stage} className={styles.group} aria-label={`${stageTitle(stage)}, ${items.length}`}>
              <div className={styles.groupHead} style={stageColourStyle(stage)} aria-hidden="true">
                <span className={styles.stage}>{CITY_STAGE_WORDS[stage]}</span>
                <span className={styles.groupCount}>{items.length}</span>
              </div>
              {stage === 'idle' ? (
                <div className={styles.idleRows}>
                  {items.map((session) => (
                    <IdleAgentRow
                      key={session.key}
                      session={session}
                      now={now}
                      shortcut={shortcutOf(session)}
                      stopProgress={actions.stopProgressOf(session)}
                      onStop={(force) => actions.requestStop(session, force)}
                      profile={profileOf(session.key)}
                      onClearContext={() => actions.clearContext(session)}
                      isClearing={actions.isClearing(session.key)}
                      onChat={() => onOpen(session.key)}
                      isChatOpen={isSessionOpen(open, session.key)}
                      hue={hueOf(session.key)}
                    />
                  ))}
                </div>
              ) : (
                <div className={styles.grid}>
                  {items.map((session) => (
                    <AgentSessionCard
                      key={session.key}
                      shortcut={shortcutOf(session)}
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
                  ))}
                </div>
              )}
            </section>
          ))}
        </div>
      </LiveAgents>
    </div>
  );
}
