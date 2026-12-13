import { useCallback, useRef, useState } from 'react';
import { AgentChatDrawer } from '../agent-chat/AgentChatDrawer';
import { NewAgentDialog } from '../agent-chat/NewAgentDialog';
import { useToasts } from '../notices/ToastProvider';
import { Button } from '../ui/Button';
import { AgentsCity } from '../agent-city/AgentsCity';
import { AgentSessionCard } from './AgentSessionCard';
import { useAgentSessionActions } from './use-agent-session-actions';
import { useAgentSessions } from './use-agent-sessions';
import { useAgentsLayout, type AgentsLayout } from './use-agents-layout';
import styles from './AgentsView.module.css';

const LAYOUTS: readonly { layout: AgentsLayout; label: string }[] = [
  { layout: 'city', label: 'City' },
  { layout: 'hq', label: 'HQ' },
  { layout: 'cards', label: 'Cards' },
];

/**
 * The Agents view: every Claude Code session running on this Mac, with its subagents, in place of the board
 * (ADR 0022). It shows them as a neon street (ADR 0024) or a top-down HQ room (ADR 0028), where agents walk to
 * what they are doing, or as a grid of cards, remembered between launches. A session's name opens it where it lives; Stop asks first.
 */
export function AgentsView() {
  const snapshot = useAgentSessions();
  const { layout, setLayout } = useAgentsLayout();
  const actions = useAgentSessionActions(snapshot?.sessions);
  const [chat, setChat] = useState<{ key: string; isOpenedByPerson: boolean } | null>(null);
  const chatOpener = useRef<HTMLElement | null>(null);
  const openChat = useCallback((key: string) => {
    chatOpener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setChat({ key, isOpenedByPerson: true });
  }, []);
  const continueChat = useCallback((key: string) => setChat({ key, isOpenedByPerson: false }), []);
  const notify = useToasts();
  const newAgentButton = useRef<HTMLElement | null>(null);
  const [isStartingAgent, setIsStartingAgent] = useState(false);
  const onAgentStarted = useCallback(
    (key: string | null, notice: string | null) => {
      setIsStartingAgent(false);
      if (notice !== null) notify(notice);
      if (key === null) return;
      chatOpener.current = newAgentButton.current;
      setChat({ key, isOpenedByPerson: true });
    },
    [notify],
  );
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

  return (
    <div className={styles.layout}>
      <div className={styles.view} data-scroll-container>
        <div className={styles.toolbar}>
          <Button
            shortcut="newAgent"
            onClick={(event) => {
              newAgentButton.current = event.currentTarget;
              setIsStartingAgent(true);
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
            now={snapshot.now}
            actions={actions}
            onChat={openChat}
          />
        ) : (
          snapshot.sessions.length > 0 && (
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
                  onChat={() => openChat(session.key)}
                />
              ))}
            </div>
          )
        )}
        {actions.confirmation}
        {isStartingAgent && <NewAgentDialog onStarted={onAgentStarted} onClose={() => setIsStartingAgent(false)} />}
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
