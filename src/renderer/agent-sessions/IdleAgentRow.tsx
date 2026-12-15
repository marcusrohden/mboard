import { useRef } from 'react';
import type { AgentSession } from '../../shared/contract';
import { CITY_STAGE_WORDS } from '../agent-city/city-text';
import { ariaShortcut, formatShortcut, type ShortcutId } from '../shortcuts/keymap';
import { Button } from '../ui/Button';
import { formatUptime, sessionName } from './agent-session-text';
import { chatOpenerFor, HideControl, StopControl, type StopProgress } from './AgentSessionCard';
import { stageColourStyle } from './StageSummary';
import styles from './AgentsView.module.css';

interface IdleAgentRowProps {
  session: AgentSession;
  now: number;
  stopProgress: StopProgress;
  /** The key that opens its chat, ⌘1 to ⌘9 by its place in the Cards view (ADR 0039). */
  shortcut: ShortcutId | null;
  onStop: (force: boolean) => void;
  /** Runs `/clear` in the session, for one in a terminal, which Herdr hosts. */
  onClearContext: () => void;
  isClearing: boolean;
  /** Whether the person hid the agent, which then shows only when hidden agents do, faded (ADR 0053). */
  isHidden: boolean;
  onToggleHidden: () => void;
  /** Opens the session's conversation in the chat drawer, from its name or a click anywhere on the row. */
  onChat: () => void;
}

/**
 * An idle session in the Cards view, on one line (ADR 0047): its dot in the idle colour, its name, which opens its
 * chat as a click anywhere else on the row does, how long it has run and its tool calls, Clear context for a terminal
 * session, the eye that hides it (ADR 0053), and the bin that stops it.
 */
export function IdleAgentRow({
  session,
  now,
  stopProgress,
  shortcut,
  onStop,
  onClearContext,
  isClearing,
  isHidden,
  onToggleHidden,
  onChat,
}: IdleAgentRowProps) {
  const nameRef = useRef<HTMLButtonElement>(null);
  const name = sessionName(session);
  const { toolCalls } = session.activity;
  const details = [
    formatUptime(session.record.startedAt, now),
    `${toolCalls} tool ${toolCalls === 1 ? 'call' : 'calls'}`,
  ].filter((part) => part !== '');
  return (
    <article
      className={styles.idleRow}
      data-opens-chat="true"
      data-hidden={isHidden}
      style={stageColourStyle('idle')}
      aria-label={`${name}, ${CITY_STAGE_WORDS.idle}`}
      onClick={chatOpenerFor(onChat, nameRef)}
    >
      <span className={styles.sessionDot} aria-hidden="true" />
      <button
        ref={nameRef}
        type="button"
        className={styles.titleButton}
        aria-label={`Chat with ${name}`}
        aria-keyshortcuts={shortcut === null ? undefined : ariaShortcut(shortcut)}
        data-chat-opener={session.key}
        onClick={onChat}
      >
        {name}
      </button>
      {shortcut !== null && (
        <kbd className={styles.agentKey} aria-hidden="true">
          {formatShortcut(shortcut)}
        </kbd>
      )}
      <span className={styles.idleDetails}>{details.join(' · ')}</span>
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
      <HideControl name={name} isHidden={isHidden} onToggle={onToggleHidden} />
      <StopControl progress={stopProgress} name={name} onStop={onStop} />
    </article>
  );
}
