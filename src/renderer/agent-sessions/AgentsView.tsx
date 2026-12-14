import { useCallback, useEffect, useRef, useState } from 'react';
import type { LocalDate, Task, TaskId } from '../../domain';
import type { AgentSessionsSnapshot } from '../../shared/contract';
import { AgentChatDrawer } from '../agent-chat/AgentChatDrawer';
import { Button } from '../ui/Button';
import { AgentsCity } from '../agent-city/AgentsCity';
import { ACTIVE_CITY_THEME } from '../agent-city/themes';
import { useAgentColours } from '../agent-city/use-agent-colours';
import { AgentSessionCard } from './AgentSessionCard';
import { ColumnTasks } from './ColumnTasks';
import { LiveAgents } from './LiveAgents';
import { findSelectedAgent } from './selected-agent';
import { SubagentDetails } from './SubagentDetails';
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
  /** The active profile's tasks, shown above the agents a column at a time (ADR 0030, ADR 0033). */
  tasks: readonly Task[];
  today: LocalDate;
  onOpenTask: (id: TaskId) => void;
  /** Opens the New agent dialog: for a task, or for an agent on its own. */
  onNewAgent: (taskId: TaskId | null) => void;
  chatRequest: ChatRequest | null;
}

/** The chat shown: its session, the agent picked for it, and the person's latest request to type to it. */
interface ShownChat {
  key: string;
  /** The agent whose details show above the chat: the session, or a subagent of it picked in the city. */
  agentKey: string;
  /** A new number each time the person asks to type to the session, or `null` when the chat followed a pane. */
  focusRequest: number | null;
}

/**
 * The Agents view: every Claude Code session running on this Mac, with its subagents, in place of the board
 * (ADR 0022), in a Live agents box under the tasks of a column the person picks (ADR 0030, ADR 0033), whose heading holds New agent and the
 * choice of layout. It shows them as a neon street (ADR 0024) or a top-down HQ room (ADR 0028), where agents walk to
 * what they are doing, or as a grid of cards, remembered between launches. Each session keeps one colour everywhere,
 * its chat included. Clicking an agent brings its Herdr pane forward and opens its chat, ready to type to, with the
 * agent's details, Open and Stop on top; a session's name opens it where it lives; Stop asks first.
 */
export function AgentsView({ snapshot, tasks, today, onOpenTask, onNewAgent, chatRequest }: AgentsViewProps) {
  const { layout, setLayout } = useAgentsLayout();
  const actions = useAgentSessionActions(snapshot?.sessions);
  const { colours, hueOf } = useAgentColours(snapshot?.sessions, ACTIVE_CITY_THEME);
  const [chat, setChat] = useState<ShownChat | null>(null);
  const chatRef = useRef<HTMLDivElement>(null);
  const chatOpener = useRef<HTMLElement | null>(null);
  const focusRequests = useRef(0);
  const showChatFor = useCallback((key: string, agentKey: string, opener: HTMLElement | null) => {
    if (!chatRef.current?.contains(opener)) chatOpener.current = opener;
    focusRequests.current += 1;
    setChat({ key, agentKey, focusRequest: focusRequests.current });
  }, []);
  const openChat = useCallback(
    (key: string, agentKey: string = key) =>
      showChatFor(key, agentKey, document.activeElement instanceof HTMLElement ? document.activeElement : null),
    [showChatFor],
  );
  const continueChat = useCallback((key: string) => setChat({ key, agentKey: key, focusRequest: null }), []);
  const newAgentButton = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (chatRequest !== null) showChatFor(chatRequest.key, chatRequest.key, newAgentButton.current);
  }, [chatRequest, showChatFor]);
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

  const sessions = snapshot.sessions;
  const selectAgent = (agentKey: string): void => {
    const picked = findSelectedAgent(sessions, agentKey);
    if (picked === null) return;
    actions.reveal(agentKey);
    openChat(picked.session.key, agentKey);
  };
  const columnTasksBox = (
    <ColumnTasks tasks={tasks} today={today} onOpen={onOpenTask} onStartAgent={(id) => onNewAgent(id)} />
  );
  const liveAgentsActions = (
    <>
      <Button
        className={styles.newAgent}
        shortcut="newAgent"
        onClick={(event) => {
          newAgentButton.current = event.currentTarget;
          onNewAgent(null);
        }}
      >
        New agent
      </Button>
      <select
        className={styles.layoutPicker}
        aria-label="Show agents as"
        value={layout}
        onChange={(event) => setLayout(event.target.value as AgentsLayout)}
      >
        {LAYOUTS.map((option) => (
          <option key={option.layout} value={option.layout}>
            {option.label}
          </option>
        ))}
      </select>
    </>
  );
  const shownSession = chat === null ? undefined : sessions.find((session) => session.key === chat.key);
  const shownAgent = chat === null ? null : findSelectedAgent(sessions, chat.agentKey);
  const chatDetails = shownSession !== undefined && (
    <>
      {shownAgent?.kind === 'subagent' && <SubagentDetails subagent={shownAgent.subagent} parent={shownSession} />}
      <AgentSessionCard
        session={shownSession}
        now={snapshot.now}
        stopProgress={actions.stopProgressOf(shownSession)}
        isOpening={actions.isOpening(shownSession.key)}
        onOpen={() => actions.open(shownSession.key)}
        onStop={(force) => actions.requestStop(shownSession, force)}
      />
    </>
  );

  return (
    <div className={styles.layout}>
      <div className={styles.view} data-scroll-container>
        {layout !== 'cards' ? (
          <AgentsCity
            scene={layout === 'hq' ? 'hq' : 'street'}
            sessions={sessions}
            containers={snapshot.containers}
            colours={colours}
            hueOf={(key) => hueOf(key) ?? ACTIVE_CITY_THEME.billboard.neon}
            selectedKey={chat === null ? null : shownAgent !== null ? chat.agentKey : chat.key}
            onSelect={selectAgent}
            liveAgentsActions={liveAgentsActions}
          >
            {columnTasksBox}
          </AgentsCity>
        ) : (
          <div className={styles.sections}>
            {columnTasksBox}
            <LiveAgents count={sessions.length} actions={liveAgentsActions}>
              <div className={styles.grid}>
                {sessions.map((session) => (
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
            </LiveAgents>
          </div>
        )}
        {actions.confirmation}
      </div>
      <div ref={chatRef} className={styles.chat}>
        {chat !== null && (
          <AgentChatDrawer
            key={chat.key}
            chatKey={chat.key}
            session={shownSession}
            hue={hueOf(chat.key)}
            details={chatDetails}
            onClose={closeChat}
            onContinue={continueChat}
            focusRequest={chat.focusRequest}
          />
        )}
      </div>
    </div>
  );
}
