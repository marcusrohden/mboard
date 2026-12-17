import { useRef } from 'react';
import type { CityStage } from '../../domain';
import type { AgentSession } from '../../shared/contract';
import { CITY_STAGE_WORDS } from '../agent-city/city-text';
import { Button } from '../ui/Button';
import { backgroundTasksLabel, formatUptime, sessionName } from './agent-session-text';
import { OPEN_AGENT_RING } from './agent-layout';
import { agentEntryStyle, chatOpenerFor, StopControl, ProfileTag, type StopProgress } from './AgentSessionCard';
import styles from './AgentsView.module.css';

interface IdleAgentRowProps {
  session: AgentSession;
  /** The resting stage the row shows: idle, or not active once idle past the person's limit (ADR 0067). */
  stage: Extract<CityStage, 'idle' | 'inactive'>;
  now: number;
  stopProgress: StopProgress;
  onStop: (force: boolean) => void;
  /** Runs `/clear` in the session, for one in a terminal, which Herdr hosts. */
  onClearContext: () => void;
  isClearing: boolean;
  /** The name of the profile the agent belongs to, shown in a tag beside its name (ADR 0061), or `null` for none. */
  profile: string | null;
  /** Opens the session's conversation in the chat drawer, from its name or a click anywhere on the row. */
  onChat: () => void;
  /** Whether its chat is the one the drawer shows, which rings the row in the agent's own colour. */
  isChatOpen: boolean;
  /** The agent's own colour, as in the city, the HQ and its chat. */
  hue: string | undefined;
}

/**
 * An idle or not active session in the Cards view, on one line (ADR 0047, ADR 0067): its dot in its stage's colour,
 * its name, which opens its chat as a click anywhere else on the row does, and its profile's tag (ADR 0061), how long
 * it has run and its tool calls, what it left running in the background (ADR 0070), Clear context for a terminal
 * session, and the bin that stops it. While its chat is open, the row is ringed and tinted in the agent's own colour,
 * the chat's.
 */
export function IdleAgentRow({
  session,
  stage,
  now,
  stopProgress,
  onStop,
  onClearContext,
  isClearing,
  profile,
  onChat,
  isChatOpen,
  hue,
}: IdleAgentRowProps) {
  const nameRef = useRef<HTMLButtonElement>(null);
  const name = sessionName(session);
  const background = backgroundTasksLabel(session);
  const { toolCalls } = session.activity;
  const details = [
    formatUptime(session.record.startedAt, now),
    `${toolCalls} tool ${toolCalls === 1 ? 'call' : 'calls'}`,
  ].filter((part) => part !== '');
  return (
    <article
      className={`${styles.idleRow} ${OPEN_AGENT_RING}`}
      data-opens-chat="true"
      style={agentEntryStyle(stage, isChatOpen, hue)}
      aria-label={`${name}, ${CITY_STAGE_WORDS[stage]}`}
      aria-current={isChatOpen || undefined}
      onClick={chatOpenerFor(onChat, nameRef)}
    >
      <span className={styles.sessionDot} aria-hidden="true" />
      <button
        ref={nameRef}
        type="button"
        className={styles.titleButton}
        aria-label={`Chat with ${name}`}
        data-chat-opener={session.key}
        onClick={onChat}
      >
        {name}
      </button>
      {profile !== null && <ProfileTag name={profile} />}
      <span className={styles.idleDetails}>{details.join(' · ')}</span>
      {background !== null && <span className={styles.background}>{background}</span>}
      {session.record.entrypoint === 'cli' && (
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
      <StopControl progress={stopProgress} name={name} onStop={onStop} />
    </article>
  );
}
