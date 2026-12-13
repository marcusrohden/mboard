import { useCallback, useEffect, useRef, useState } from 'react';
import type { LocalDate, Task, TaskId } from '../../domain';
import type { AgentSessionsSnapshot } from '../../shared/contract';
import { AgentChatDrawer } from '../agent-chat/AgentChatDrawer';
import { Button } from '../ui/Button';
import { AgentsCity } from '../agent-city/AgentsCity';
import { AgentSessionCard } from './AgentSessionCard';
import { InProgressTasks } from './InProgressTasks';
import { useAgentSessionActions } from './use-agent-session-actions';
import { useAgentsLayout, type AgentsLayout } from './use-agents-layout';
import styles from './AgentsView.module.css';

const LAYOUTS: readonly { layout: AgentsLayout; label: string }[] = [
  { layout: 'city', label: 'City' },
  { layout: 'hq', label: 'HQ' },
  { layout: 'cards', label: 'Cards' },
];

/** A request to open the chat on a session, such as a new agent's: a new `sequence` opens it again. */
export interface ChatRequest {
  key: string;
  sequence: number;
}

interface AgentsViewProps {
  /** The agent sessions, watched by the board screen, or `null` until the first snapshot. */
  snapshot: AgentSessionsSnapshot | null;
  /** The active profile's live In progress tasks, shown beside the agents (ADR 0030). */
  inProgress: readonly Task[];
  today: LocalDate;
  onOpenTask: (id: TaskId) => void;
  /** Opens the New agent dialog: for a task, or for an agent on its own. */
  onNewAgent: (taskId: TaskId | null) => void;
  chatRequest: ChatRequest | null;
}

/**
 * The Agents view: every Claude Code session running on this Mac, with its subagents, in place of the board
 * (ADR 0022), with the In progress tasks above them (ADR 0030). It shows them as a neon street (ADR 0024) or a top-down HQ
 * room (ADR 0028), where agents walk to what they are doing, or as a grid of cards, remembered between launches.
 * Clicking an agent in Herdr brings its pane forward there; a session's name opens it where it lives; Stop asks first.
 */
export function AgentsView({ snapshot, inProgress, today, onOpenTask, onNewAgent, chatRequest }: AgentsViewProps) {
  const { layout, setLayout } = useAgentsLayout();
  const actions = useAgentSessionActions(snapshot?.sessions);
  const [chat, setChat] = useState<{ key: string; isOpenedByPerson: boolean } | null>(null);
  const chatOpener = useRef<HTMLElement | null>(null);
  const openChat = useCallback((key: string) => {
    chatOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setChat({ key, isOpenedByPerson: true });
  }, []);
  const continueChat = useCallback((key: string) => setChat({ key, isOpenedByPerson: false }), []);
  const newAgentButton = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (chatRequest === null) return;
    chatOpener.current = newAgentButton.current;
    setChat({ key: chatRequest.key, isOpenedByPerson: true });
  }, [chatRequest]);
  const closeChat = useCallback(() => {
    setChat(null);
    if (chatOpener.current?.isConnected === true) chatOpener.current.focus();
    chatOpener.current = null;
  }, []);

  if (snapshot === null) {
    return (
      <p role="status" className={styles.loading}>
        Looking for agent sessions…
      </p>
    );
  }

  const inProgressTasks = (
    <InProgressTasks tasks={inProgress} today={today} onOpen={onOpenTask} onStartAgent={(id) => onNewAgent(id)} />
  );

  return (
    <div className={styles.layout}>
      <div className={styles.view} data-scroll-container>
        <div className={styles.toolbar}>
          <Button
            shortcut="newAgent"
            onClick={(event) => {
              newAgentButton.current = event.currentTarget;
              onNewAgent(null);
            }}
          >
            New agent
          </Button>
          <div className={styles.layouts} role="group" aria-label="Show agents as">
            {LAYOUTS.map((option) => (
              <button
                key={option.layout}
                type="button"
                className={styles.layoutButton}
                aria-pressed={layout === option.layout}
                onClick={() => setLayout(option.layout)}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
        {snapshot.sessions.length === 0 && (
          <p className={styles.empty}>
            No Claude Code sessions are running on this Mac. Sessions in the cloud, on the web or on your phone
            don&apos;t show here.
          </p>
        )}
        {layout !== 'cards' ? (
          <AgentsCity
            scene={layout === 'hq' ? 'hq' : 'street'}
            sessions={snapshot.sessions}
            containers={snapshot.containers}
            now={snapshot.now}
            actions={actions}
            onChat={openChat}
          >
            {inProgressTasks}
          </AgentsCity>
        ) : (
          <>
            {inProgressTasks}
            {snapshot.sessions.length > 0 && (
              <div className={styles.grid}>
                {snapshot.sessions.map((session) => (
                  <AgentSessionCard
                    key={session.key}
                    session={session}
                    now={snapshot.now}
                    stopProgress={actions.stopProgressOf(session)}
                    isOpening={actions.isOpening(session.key)}
                    onOpen={() => actions.open(session.key)}
                    onStop={(force) => actions.requestStop(session, force)}
                    onClearContext={() => actions.clearContext(session)}
                    isClearing={actions.isClearing(session.key)}
                    onChat={() => openChat(session.key)}
                  />
                ))}
              </div>
            )}
          </>
        )}
        {actions.confirmation}
      </div>
      {chat !== null && (
        <AgentChatDrawer
          key={chat.key}
          chatKey={chat.key}
          session={snapshot.sessions.find((session) => session.key === chat.key)}
          onClose={closeChat}
          onContinue={continueChat}
          takesFocus={chat.isOpenedByPerson}
        />
      )}
    </div>
  );
}
