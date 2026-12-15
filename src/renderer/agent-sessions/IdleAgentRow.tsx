import { useRef } from 'react';
import type { AgentSession } from '../../shared/contract';
import { CITY_STAGE_WORDS } from '../agent-city/city-text';
import { ariaShortcut, formatShortcut, type ShortcutId } from '../shortcuts/keymap';
import { formatUptime, sessionName } from './agent-session-text';
import { chatOpenerFor, StopControl, type StopProgress } from './AgentSessionCard';
import { stageColourStyle } from './StageSummary';
import styles from './AgentsView.module.css';

interface IdleAgentRowProps {
  session: AgentSession;
  now: number;
  stopProgress: StopProgress;
  /** The key that opens its chat, ⌘1 to ⌘9 by its place in the Cards view (ADR 0039). */
  shortcut: ShortcutId | null;
  onStop: (force: boolean) => void;
  /** Opens the session's conversation in the chat drawer, from its name or a click anywhere on the row. */
  onChat: () => void;
}

/**
 * An idle session in the Cards view, on one line (ADR 0047): its dot in the idle colour, its name, which opens its
 * chat as a click anywhere else on the row does, how long it has run and its tool calls, and the bin that stops it.
 */
export function IdleAgentRow({ session, now, stopProgress, shortcut, onStop, onChat }: IdleAgentRowProps) {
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
      <StopControl progress={stopProgress} name={name} onStop={onStop} />
    </article>
  );
}
